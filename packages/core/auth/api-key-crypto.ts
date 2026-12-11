import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Server-only API key secret helpers. Import from
 * `@renkonos/core/api-key-crypto` — not the package barrel — so browser
 * bundles never see `node:crypto`.
 */

const KEY_PREFIX = "rk_";
/** 32 bytes ≈ 256 bits of entropy, base64url so it survives headers and URLs. */
const KEY_BYTES = 32;

export const generateApiKeySecret = (): string =>
  `${KEY_PREFIX}${randomBytes(KEY_BYTES).toString("base64url")}`;

export const hashApiKeySecret = (secret: string): string =>
  createHash("sha256").update(secret).digest("hex");

/**
 * Constant-time compare of two hex digests. Both sides are fixed-length here,
 * so this only guards against byte-wise early exit; length is not secret.
 */
export const apiKeyHashMatches = (a: string, b: string): boolean =>
  a.length === b.length &&
  timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
