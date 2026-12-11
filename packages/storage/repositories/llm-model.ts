import type { ResultAsync } from "@onrails/result";
import {
  type LlmModel,
  type LlmModelRole,
  LlmModelSchema,
  type LlmModelUpsertInput,
  type LlmProvider,
  tryAsync,
  trySync,
} from "@renkonos/core";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import {
  parseFirstRowOr,
  parseRowOrNull,
  parseRows,
  Repository,
} from "../repo-kit";
import { llmModels } from "../schema";

type ListModelsOptions = {
  provider?: LlmProvider;
  role?: LlmModelRole;
  enabled?: boolean;
};

type LlmModelSetDefaultInput = {
  provider: LlmProvider;
  role: LlmModelRole;
  modelId: string;
};

/**
 * Strips entries whose value is `undefined`. Used to build partial
 * UPDATE sets where only caller-supplied fields should overwrite the
 * existing row — `null` is a meaningful "clear this column" value and
 * is preserved.
 */
function pickDefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key in obj) {
    if (obj[key] !== undefined) out[key] = obj[key];
  }
  return out;
}

const rowToLlmModel = (row: typeof llmModels.$inferSelect): LlmModel =>
  LlmModelSchema.parse(row);

const buildLlmModelInsertValues = (
  input: LlmModelUpsertInput,
  id: string,
  displayName: string,
  role: LlmModelRole,
  now: Date,
) => ({
  id,
  provider: input.provider,
  modelId: input.modelId,
  displayName,
  role,
  contextLength: input.contextLength ?? null,
  embeddingDim: input.embeddingDim ?? null,
  toolCalling: input.toolCalling ?? true,
  enabled: input.enabled ?? true,
  metadata: input.metadata ?? {},
  lastSeenAt: input.lastSeenAt ?? null,
  createdAt: now,
  updatedAt: now,
});

const buildLlmModelConflictSet = (
  input: LlmModelUpsertInput,
  displayName: string,
  role: LlmModelRole,
  now: Date,
) => ({
  displayName,
  role,
  ...pickDefined({
    contextLength: input.contextLength,
    embeddingDim: input.embeddingDim,
    toolCalling: input.toolCalling,
    enabled: input.enabled,
    metadata: input.metadata,
    lastSeenAt: input.lastSeenAt,
  }),
  updatedAt: now,
});

/**
 * Reads + writes against the `llm_models` catalog. Discovery, the
 * inference factory, and the agent-model resolver all funnel through
 * this repo so the catalog is the single source of truth for which
 * model ids are valid for a given provider/role.
 */
export class LlmModelRepository extends Repository {
  /**
   * Returns catalog rows filtered by any combination of provider, role,
   * and enabled flag. `role: "completion"` includes rows whose stored
   * role is `both` (and vice versa for embedding) — Ollama tags don't
   * distinguish, so a single row can fill either slot.
   */
  list(options: ListModelsOptions = {}): ResultAsync<LlmModel[], Error> {
    const { provider, role, enabled } = options;
    const conditions = [
      provider ? eq(llmModels.provider, provider) : undefined,
      role ? sql`${llmModels.role} IN (${role}, 'both')` : undefined,
      enabled !== undefined ? eq(llmModels.enabled, enabled) : undefined,
    ].filter((c): c is NonNullable<typeof c> => c !== undefined);

    return tryAsync(
      this.db
        .select()
        .from(llmModels)
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(llmModels.provider, llmModels.modelId),
    ).andThen(parseRows(rowToLlmModel));
  }

  /**
   * Inserts or refreshes a catalog row keyed by (provider, model_id).
   * Discovery passes call this for every advertised model; manual
   * curation goes through the dashboard, which calls into the same
   * code path.
   */
  upsert(input: LlmModelUpsertInput): ResultAsync<LlmModel, Error> {
    const id = crypto.randomUUID();
    const displayName = input.displayName ?? input.modelId;
    const role: LlmModelRole = input.role ?? "both";
    const now = new Date();

    return tryAsync(
      this.db
        .insert(llmModels)
        .values(buildLlmModelInsertValues(input, id, displayName, role, now))
        .onConflictDoUpdate({
          target: [llmModels.provider, llmModels.modelId],
          set: buildLlmModelConflictSet(input, displayName, role, now),
        })
        .returning(),
    ).andThen(
      // ON CONFLICT DO UPDATE ... RETURNING always yields the row in
      // Postgres (unlike DO NOTHING), so an empty result is a real error.
      parseFirstRowOr(
        rowToLlmModel,
        `llm-model upsert: no row returned for ${input.provider}/${input.modelId}`,
      ),
    );
  }

  /**
   * Staleness sweep: disables this provider's still-enabled rows that the
   * latest discovery pass didn't refresh — i.e. last seen before `seenBefore`,
   * or never stamped — so models removed upstream stop being selectable.
   * `isDefault` is left intact; `getDefault` already filters on `enabled`, and
   * a model that re-appears is re-enabled by the next discovery pass (which
   * upserts with `enabled: true`). Returns the row count.
   */
  disableStale(
    provider: LlmProvider,
    seenBefore: Date,
  ): ResultAsync<number, Error> {
    return tryAsync(
      this.db
        .update(llmModels)
        .set({ enabled: false, updatedAt: new Date() })
        .where(
          and(
            eq(llmModels.provider, provider),
            eq(llmModels.enabled, true),
            or(
              isNull(llmModels.lastSeenAt),
              lt(llmModels.lastSeenAt, seenBefore),
            ),
          ),
        )
        .returning({ id: llmModels.id })
        .then((rows) => rows.length),
    );
  }

  /**
   * Returns the active default for the given provider/role, falling
   * back to the `both`-role default when no role-specific default
   * exists. Used by the inference factory + agent model resolver when
   * settings.json doesn't pin a specific id.
   */
  getDefault(
    provider: LlmProvider,
    role: LlmModelRole,
  ): ResultAsync<LlmModel | null, Error> {
    return tryAsync(
      this.db.query.llmModels.findFirst({
        where: and(
          eq(llmModels.provider, provider),
          eq(llmModels.isDefault, true),
          eq(llmModels.enabled, true),
          sql`${llmModels.role} IN (${role}, 'both')`,
        ),
      }),
    ).andThen(parseRowOrNull(rowToLlmModel));
  }

  /**
   * Looks up the catalog row for an exact (provider, modelId) pair — the
   * natural key. Used to resolve a model's `contextLength` once the agent
   * turn has settled on the model it's actually calling, which may be a
   * `settings.json` pin rather than the provider's `is_default` row.
   */
  findByProviderAndModelId(
    provider: LlmProvider,
    modelId: string,
  ): ResultAsync<LlmModel | null, Error> {
    return tryAsync(
      this.db.query.llmModels.findFirst({
        where: and(
          eq(llmModels.provider, provider),
          eq(llmModels.modelId, modelId),
        ),
      }),
    ).andThen(parseRowOrNull(rowToLlmModel));
  }

  /**
   * Atomically promotes a (provider, modelId) row to the default for
   * the given role. Clears any existing default for the same
   * provider/role first so the partial unique index never trips.
   */
  setDefault(input: LlmModelSetDefaultInput): ResultAsync<LlmModel, Error> {
    return tryAsync(
      this.db.transaction(async (tx) => {
        // Clear current default(s) for this provider/role pairing.
        await tx
          .update(llmModels)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(
            and(
              eq(llmModels.provider, input.provider),
              eq(llmModels.isDefault, true),
              sql`${llmModels.role} IN (${input.role}, 'both')`,
            ),
          );

        const [updatedRow] = await tx
          .update(llmModels)
          .set({ isDefault: true, enabled: true, updatedAt: new Date() })
          .where(
            and(
              eq(llmModels.provider, input.provider),
              eq(llmModels.modelId, input.modelId),
            ),
          )
          .returning();

        if (!updatedRow) {
          throw new Error(
            `llm-model setDefault: no row matched ${input.provider}/${input.modelId}`,
          );
        }
        return updatedRow;
      }),
    ).andThen((row) => trySync(() => rowToLlmModel(row)));
  }

  /**
   * Manual override for the tool-calling capability flag. Discovery
   * sets a best-guess value from provider metadata; users may need to
   * flip it for known-bad combinations the catalog doesn't yet know
   * about.
   */
  setToolCalling(
    id: string,
    toolCalling: boolean,
  ): ResultAsync<LlmModel, Error> {
    return tryAsync(
      this.db
        .update(llmModels)
        .set({ toolCalling, updatedAt: new Date() })
        .where(eq(llmModels.id, id))
        .returning(),
    ).andThen(
      parseFirstRowOr(
        rowToLlmModel,
        `llm-model setToolCalling: no row with id ${id}`,
      ),
    );
  }

  /**
   * Cheap existence check used by boot-time seeding. Returns true when
   * the catalog has zero rows; the seed pass populates from discovery
   * (or, if discovery fails offline, from settings.json fallbacks).
   */
  isEmpty(): ResultAsync<boolean, Error> {
    return tryAsync(
      this.db.select({ count: sql<number>`count(*)::int` }).from(llmModels),
    ).map((rows) => (rows[0]?.count ?? 0) === 0);
  }
}
