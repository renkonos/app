import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isErr, isOk } from "@onrails/result";
import {
  buildAppleMobileConfig,
  formatCertFilename,
  parsePemCertificate,
  readConfiguredTlsCaCert,
  toTlsCertInfoDto,
} from "./tls-cert";

describe("tls-cert", () => {
  const workDir = join(tmpdir(), `renkonos-tls-cert-spec-${Date.now()}`);
  const certFile = join(workDir, "root.crt");
  const keyFile = join(workDir, "root.key");
  let samplePem = "";

  beforeAll(async () => {
    const res = Bun.spawnSync([
      "sh",
      "-c",
      `mkdir -p "${workDir}" && openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout "${keyFile}" -out "${certFile}" -days 1 -subj "/CN=RenkonOS Test CA"`,
    ]);
    if (res.exitCode !== 0) {
      throw new Error(`openssl failed: ${res.stderr.toString()}`);
    }
    samplePem = await Bun.file(certFile).text();
  });

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("parses a valid PEM certificate and extracts CN and SHA-256 fingerprint", () => {
    const parsed = parsePemCertificate(samplePem);
    expect(isOk(parsed)).toBe(true);
    if (!isOk(parsed)) return;

    expect(parsed.value.subject).toBe("RenkonOS Test CA");
    expect(parsed.value.issuer).toBe("RenkonOS Test CA");
    expect(parsed.value.fingerprintSha256).toMatch(
      /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/,
    );
    expect(parsed.value.derBase64.length).toBeGreaterThan(100);
    expect(parsed.value.pem).toContain("BEGIN CERTIFICATE");
  });

  it.each([
    { label: "empty string", input: "" },
    { label: "plain text", input: "not a certificate" },
    {
      label: "corrupted PEM body",
      input: "-----BEGIN CERTIFICATE-----\nINVALID\n-----END CERTIFICATE-----",
    },
  ])("rejects invalid PEM ($label)", ({ input }) => {
    const parsed = parsePemCertificate(input);
    expect(isErr(parsed)).toBe(true);
  });

  it("reads null when no path is configured", async () => {
    const res = await readConfiguredTlsCaCert("");
    expect(isOk(res)).toBe(true);
    if (isOk(res)) expect(res.value).toBeNull();
  });

  it("reads and parses a configured certificate file", async () => {
    const res = await readConfiguredTlsCaCert(certFile);
    expect(isOk(res)).toBe(true);
    if (!isOk(res) || !res.value) return;
    expect(res.value.subject).toBe("RenkonOS Test CA");
    const dto = toTlsCertInfoDto(res.value);
    expect(dto.configured).toBe(true);
    if (dto.configured) {
      expect(dto.crtPath).toBe("/api/tls/ca.crt");
      expect(dto.mobileconfigPath).toBe("/api/tls/ca.mobileconfig");
    }
  });

  it("returns an error when the configured file is missing", async () => {
    const res = await readConfiguredTlsCaCert(join(workDir, "missing.crt"));
    expect(isErr(res)).toBe(true);
  });

  it.each([
    {
      label: "lan hostname crt",
      host: "renkonos.local",
      ext: "crt" as const,
      expected: "renkonos.local-ca.crt",
    },
    {
      label: "lan hostname mobileconfig",
      host: "Renkonos.Local",
      ext: "mobileconfig" as const,
      expected: "renkonos.local-ca.mobileconfig",
    },
    {
      label: "unsafe chars stripped",
      host: "../weird host!",
      ext: "crt" as const,
      expected: "..-weird-host-ca.crt",
    },
    {
      label: "empty host fallback",
      host: "   ",
      ext: "crt" as const,
      expected: "renkonos-ca.crt",
    },
  ])("formats cert filename ($label)", ({ host, ext, expected }) => {
    expect(formatCertFilename(host, ext)).toBe(expected);
  });

  it("builds a deterministic XML-escaped Apple .mobileconfig profile", () => {
    const parsed = parsePemCertificate(samplePem);
    if (isErr(parsed)) throw parsed.error;

    const first = buildAppleMobileConfig({
      derBase64: parsed.value.derBase64,
      fingerprintSha256: parsed.value.fingerprintSha256,
      host: "renkonos.local",
      displayName: "Caddy & <Local> CA",
    });
    const second = buildAppleMobileConfig({
      derBase64: parsed.value.derBase64,
      fingerprintSha256: parsed.value.fingerprintSha256,
      host: "renkonos.local",
      displayName: "Caddy & <Local> CA",
    });

    expect(first).toBe(second);
    expect(first).toContain("<string>com.apple.security.root</string>");
    expect(first).toContain("<string>Caddy &amp; &lt;Local&gt; CA</string>");
    expect(first).toContain("<string>renkonos.local-ca.crt</string>");
    expect(first).toContain(parsed.value.derBase64.slice(0, 32));
  });
});
