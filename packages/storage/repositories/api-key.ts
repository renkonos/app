import type { ResultAsync } from "@onrails/result";
import {
  type ApiKey,
  ApiKeySchema,
  type ApiKeyScope,
  apiKeyPrefixOf,
  type IssuedApiKey,
  tryAsync,
} from "@renkonos/core";
import {
  generateApiKeySecret,
  hashApiKeySecret,
} from "@renkonos/core/api-key-crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { Repository } from "../repo-kit";
import { apiKeys } from "../schema";

type Row = typeof apiKeys.$inferSelect;

const rowToApiKey = (row: Row): ApiKey => ApiKeySchema.parse(row);

export type CreateApiKeyInput = {
  name: string;
  /** `null` (or omitted) issues an unrestricted key. */
  allowedTools?: string[] | null;
};

export class ApiKeyRepository extends Repository {
  /**
   * Issues a key and returns the secret exactly once. The caller is
   * responsible for showing it to the user immediately — nothing here can
   * recover it afterwards.
   */
  create(input: CreateApiKeyInput): ResultAsync<IssuedApiKey, Error> {
    const secret = generateApiKeySecret();
    const row = {
      id: crypto.randomUUID(),
      name: input.name,
      keyHash: hashApiKeySecret(secret),
      keyPrefix: apiKeyPrefixOf(secret),
      allowedTools: input.allowedTools ?? null,
      createdAt: new Date(),
      lastUsedAt: null,
      revokedAt: null,
    };

    return tryAsync(
      this.db
        .insert(apiKeys)
        .values(row)
        .returning()
        .then(([inserted]) => {
          if (!inserted) throw new Error("api key insert returned no row");
          return { key: rowToApiKey(inserted), secret };
        }),
    );
  }

  /** Every key, newest first. Revoked keys are included and flagged. */
  list(): ResultAsync<ApiKey[], Error> {
    return tryAsync(
      this.db
        .select()
        .from(apiKeys)
        .orderBy(desc(apiKeys.createdAt))
        .then((rows) => rows.map(rowToApiKey)),
    );
  }

  /**
   * Resolves a presented secret to its scope, or `null` when no live key
   * matches. Looked up by hash rather than compared row-by-row: the database
   * does an index probe on a value the attacker cannot influence the shape of,
   * and a revoked key simply isn't in the result.
   */
  resolveScope(secret: string): ResultAsync<ApiKeyScope | null, Error> {
    return tryAsync(
      this.db
        .select()
        .from(apiKeys)
        .where(
          and(
            eq(apiKeys.keyHash, hashApiKeySecret(secret)),
            isNull(apiKeys.revokedAt),
          ),
        )
        .limit(1)
        .then(([row]) =>
          row
            ? {
                keyId: row.id,
                name: row.name,
                allowedTools: row.allowedTools,
              }
            : null,
        ),
    );
  }

  updateAllowedTools(
    id: string,
    allowedTools: string[] | null,
  ): ResultAsync<ApiKey | null, Error> {
    return tryAsync(
      this.db
        .update(apiKeys)
        .set({ allowedTools })
        .where(eq(apiKeys.id, id))
        .returning()
        .then(([row]) => (row ? rowToApiKey(row) : null)),
    );
  }

  /** Revocation is a timestamp, not a delete — past access stays auditable. */
  revoke(id: string): ResultAsync<ApiKey | null, Error> {
    return tryAsync(
      this.db
        .update(apiKeys)
        .set({ revokedAt: new Date() })
        .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
        .returning()
        .then(([row]) => (row ? rowToApiKey(row) : null)),
    );
  }

  /**
   * Best-effort "last seen" stamp. Deliberately not awaited on the auth path:
   * a write failure must never turn a valid key into a rejected request.
   */
  touch(id: string): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .update(apiKeys)
        .set({ lastUsedAt: new Date() })
        .where(eq(apiKeys.id, id))
        .then(() => undefined),
    );
  }
}
