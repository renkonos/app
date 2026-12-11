import { createHash, X509Certificate } from "node:crypto";
import {
  err,
  isErr,
  ok,
  okAsync,
  type Result,
  type ResultAsync,
  tryAsync,
} from "@onrails/result";

import {
  TLS_CA_CRT_PATH,
  TLS_CA_ENV_VAR,
  TLS_CA_MOBILECONFIG_PATH,
  type TlsCertInfoDto,
} from "~/lib/tls-cert-shared";

export {
  TLS_CA_CRT_PATH,
  TLS_CA_ENV_VAR,
  TLS_CA_MOBILECONFIG_PATH,
  type TlsCertInfoDto,
};

export type ParsedTlsCert = {
  subject: string;
  issuer: string;
  fingerprintSha256: string;
  validFrom: string;
  validTo: string;
  pem: string;
  derBase64: string;
};

const extractCommonName = (distinguishedName: string): string => {
  for (const line of distinguishedName.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("CN=")) {
      return trimmed.slice(3).trim();
    }
  }
  return distinguishedName.trim();
};

export function parsePemCertificate(pem: string): Result<ParsedTlsCert, Error> {
  const trimmed = pem.trim();
  if (!trimmed.includes("BEGIN CERTIFICATE")) {
    return err(new Error("File does not contain a PEM certificate"));
  }
  try {
    const cert = new X509Certificate(trimmed);
    return ok({
      subject: extractCommonName(cert.subject),
      issuer: extractCommonName(cert.issuer),
      fingerprintSha256: cert.fingerprint256,
      validFrom: cert.validFrom,
      validTo: cert.validTo,
      pem: `${trimmed}\n`,
      derBase64: cert.raw.toString("base64"),
    });
  } catch (cause) {
    return err(
      cause instanceof Error
        ? cause
        : new Error(`Invalid X.509 certificate: ${String(cause)}`),
    );
  }
}

export function readConfiguredTlsCaCert(
  certPath = process.env[TLS_CA_ENV_VAR]?.trim(),
): ResultAsync<ParsedTlsCert | null, Error> {
  if (!certPath) {
    return okAsync(null);
  }
  return tryAsync(async () => {
    const file = Bun.file(certPath);
    if (!(await file.exists())) {
      throw new Error(`TLS CA certificate not found at ${certPath}`);
    }
    const pem = await file.text();
    const parsed = parsePemCertificate(pem);
    if (isErr(parsed)) throw parsed.error;
    return parsed.value;
  });
}

export const toTlsCertInfoDto = (
  cert: ParsedTlsCert | null,
): TlsCertInfoDto => {
  if (!cert) return { configured: false };
  return {
    configured: true,
    subject: cert.subject,
    issuer: cert.issuer,
    fingerprintSha256: cert.fingerprintSha256,
    validFrom: cert.validFrom,
    validTo: cert.validTo,
    crtPath: TLS_CA_CRT_PATH,
    mobileconfigPath: TLS_CA_MOBILECONFIG_PATH,
  };
};

export function formatCertFilename(
  host: string,
  ext: "crt" | "mobileconfig",
): string {
  const cleaned = host
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const stem = cleaned || "renkonos";
  return `${stem}-ca.${ext}`;
}

const xmlEscape = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

/** Deterministic RFC 4122-shaped UUID from SHA-256 so re-downloads update cleanly. */
const deterministicUuid = (seed: string): string => {
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 32);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ]
    .join("-")
    .toUpperCase();
};

const wrapBase64 = (b64: string, width = 64): string => {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += width) {
    lines.push(b64.slice(i, i + width));
  }
  return lines.join("\n        ");
};

export type AppleMobileConfigInput = {
  derBase64: string;
  fingerprintSha256: string;
  host: string;
  displayName: string;
};

/**
 * Generates an Apple Configuration Profile (.mobileconfig) installing a local
 * Root CA certificate on iOS, iPadOS, and macOS.
 */
export function buildAppleMobileConfig({
  derBase64,
  fingerprintSha256,
  host,
  displayName,
}: AppleMobileConfigInput): string {
  const safeHost = host.trim() || "renkonos.local";
  const profileUuid = deterministicUuid(`profile:${fingerprintSha256}`);
  const payloadUuid = deterministicUuid(`payload:${fingerprintSha256}`);
  const idHost = safeHost.toLowerCase().replace(/[^a-z0-9.-]+/g, "-");
  const certFilename = formatCertFilename(safeHost, "crt");

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadCertificateFileName</key>
      <string>${xmlEscape(certFilename)}</string>
      <key>PayloadContent</key>
      <data>
        ${wrapBase64(derBase64)}
      </data>
      <key>PayloadDescription</key>
      <string>Installs the local HTTPS root certificate for ${xmlEscape(safeHost)}.</string>
      <key>PayloadDisplayName</key>
      <string>${xmlEscape(displayName)}</string>
      <key>PayloadIdentifier</key>
      <string>local.renkonos.${xmlEscape(idHost)}.ca.cert</string>
      <key>PayloadType</key>
      <string>com.apple.security.root</string>
      <key>PayloadUUID</key>
      <string>${payloadUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Local HTTPS root certificate for RenkonOS at ${xmlEscape(safeHost)}.</string>
  <key>PayloadDisplayName</key>
  <string>RenkonOS Local CA (${xmlEscape(safeHost)})</string>
  <key>PayloadIdentifier</key>
  <string>local.renkonos.${xmlEscape(idHost)}.ca</string>
  <key>PayloadOrganization</key>
  <string>RenkonOS</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${profileUuid}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;
}
