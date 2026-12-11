/**
 * Client-safe LAN CA constants and DTO. Kept apart from `~/server/tls-cert`,
 * which imports `node:crypto` — any client import of that module breaks the
 * dev server ("node:crypto has been externalized for browser compatibility").
 */
export const TLS_CA_CRT_PATH = "/api/tls/ca.crt";
export const TLS_CA_MOBILECONFIG_PATH = "/api/tls/ca.mobileconfig";
export const TLS_CA_ENV_VAR = "RENKONOS_TLS_CA_CERT_PATH";

export type TlsCertInfoDto =
  | { configured: false }
  | {
      configured: true;
      subject: string;
      issuer: string;
      fingerprintSha256: string;
      validFrom: string;
      validTo: string;
      crtPath: typeof TLS_CA_CRT_PATH;
      mobileconfigPath: typeof TLS_CA_MOBILECONFIG_PATH;
    };
