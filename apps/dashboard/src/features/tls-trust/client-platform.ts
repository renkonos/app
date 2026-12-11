import {
  TLS_CA_CRT_PATH,
  TLS_CA_MOBILECONFIG_PATH,
} from "~/lib/tls-cert-shared";

export const CLIENT_PLATFORMS = [
  "ios",
  "macos",
  "android",
  "windows",
  "linux",
] as const;

export type ClientPlatform = (typeof CLIENT_PLATFORMS)[number];

export const CLIENT_PLATFORM_LABELS: Record<ClientPlatform, string> = {
  ios: "iOS / iPadOS",
  macos: "macOS",
  android: "Android",
  windows: "Windows",
  linux: "Linux",
};

export function detectClientPlatform(
  userAgent: string,
  maxTouchPoints = 0,
): ClientPlatform {
  const ua = userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return "ios";
  if (ua.includes("macintosh") && maxTouchPoints > 1) return "ios";
  if (ua.includes("android")) return "android";
  if (ua.includes("mac os x") || ua.includes("macintosh")) return "macos";
  if (ua.includes("windows")) return "windows";
  return "linux";
}

export const isIosNonSafari = (userAgent: string): boolean =>
  /CriOS|FxiOS|EdgiOS|OPiOS/i.test(userAgent);

export type TrustUrls = {
  host: string;
  httpTrustUrl: string;
  httpCrtUrl: string;
  httpMobileconfigUrl: string;
  httpsHomeUrl: string;
};

/**
 * Derives plain-HTTP onboarding URLs (for QR codes and pre-trust curl commands)
 * plus the target HTTPS dashboard URL from the current browser origin.
 */
export function buildTrustUrls(origin: string): TrustUrls {
  try {
    const url = new URL(origin);
    const host = url.hostname;
    const isStandardPort =
      url.port === "" || url.port === "80" || url.port === "443";
    const httpHost = isStandardPort ? host : url.host;
    const httpBase = `http://${httpHost}`;
    const httpsBase = `https://${isStandardPort ? host : url.host}`;
    return {
      host,
      httpTrustUrl: `${httpBase}/trust`,
      httpCrtUrl: `${httpBase}${TLS_CA_CRT_PATH}`,
      httpMobileconfigUrl: `${httpBase}${TLS_CA_MOBILECONFIG_PATH}`,
      httpsHomeUrl: `${httpsBase}/`,
    };
  } catch {
    return {
      host: "localhost",
      httpTrustUrl: "/trust",
      httpCrtUrl: TLS_CA_CRT_PATH,
      httpMobileconfigUrl: TLS_CA_MOBILECONFIG_PATH,
      httpsHomeUrl: "/",
    };
  }
}

export type InstallCommands = {
  macos: string;
  windows: string;
  linuxFedora: string;
  linuxDebian: string;
};

export function buildInstallCommands(urls: TrustUrls): InstallCommands {
  const stem =
    urls.host
      .toLowerCase()
      .replace(/[^a-z0-9.-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "renkonos";
  return {
    macos: `curl -fsSL ${urls.httpCrtUrl} -o /tmp/${stem}-ca.crt && sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain /tmp/${stem}-ca.crt`,
    windows: `irm ${urls.httpCrtUrl} -OutFile "$env:TEMP\\${stem}-ca.crt"; certutil -addstore -f "ROOT" "$env:TEMP\\${stem}-ca.crt"`,
    linuxFedora: `curl -fsSL ${urls.httpCrtUrl} | sudo tee /etc/pki/ca-trust/source/anchors/${stem}-ca.crt > /dev/null && sudo update-ca-trust extract`,
    linuxDebian: `curl -fsSL ${urls.httpCrtUrl} | sudo tee /usr/local/share/ca-certificates/${stem}-ca.crt > /dev/null && sudo update-ca-certificates`,
  };
}
