import { z } from "zod";

/**
 * Issued API keys with a per-key tool scope.
 *
 * The threat this addresses is blast radius, not authentication: one shared
 * key means any client holding it can call every tool, including the mutating
 * and outbound ones (`artifact_forget`, `browser_run`). A key issued to a
 * read-only integration should not be able to delete an artifact because it
 * was handed the same secret the owner uses.
 *
 * Crypto helpers (`generateApiKeySecret`, `hashApiKeySecret`, …) live in
 * `@renkonos/core/api-key-crypto` — keep them out of this barrel so the
 * dashboard client can import schemas/types without pulling `node:crypto`.
 */
export const ApiKeySchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(100),
  /** Non-secret display fragment, e.g. `rk_a1b2c3d4`. */
  keyPrefix: z.string(),
  /**
   * Tools this key may call. `null` means unrestricted — the behaviour of the
   * pre-existing single-key setup, and what a key created without an explicit
   * selection gets. An empty array authenticates but permits nothing.
   */
  allowedTools: z.array(z.string()).nullable(),
  createdAt: z.coerce.date(),
  lastUsedAt: z.coerce.date().nullable(),
  revokedAt: z.coerce.date().nullable(),
});

export type ApiKey = z.infer<typeof ApiKeySchema>;

/** What the caller of a request resolved to, once the key is matched. */
export type ApiKeyScope = {
  keyId: string;
  name: string;
  /** `null` = unrestricted. */
  allowedTools: string[] | null;
};

/**
 * The full secret, returned exactly once at creation. Nothing stores it: the
 * row keeps only `keyHash`, so a key that isn't copied here is unrecoverable
 * and must be reissued — which is the property that makes the hash-at-rest
 * design worth having.
 */
export type IssuedApiKey = {
  key: ApiKey;
  secret: string;
};

/** Enough of the secret to recognize it in a list, never enough to use it. */
export const apiKeyPrefixOf = (secret: string): string => secret.slice(0, 11);

/**
 * Whether a resolved scope permits one tool. A revoked key never reaches this
 * — it fails authentication first — so this is purely about scope.
 */
export const isToolAllowed = (
  scope: ApiKeyScope | undefined,
  toolName: string,
): boolean =>
  scope === undefined ||
  scope.allowedTools === null ||
  scope.allowedTools.includes(toolName);
