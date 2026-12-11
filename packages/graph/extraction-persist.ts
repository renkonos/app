import { V } from "@authaz/vorpal-ts/fn";
import { isErr, isOk, okAsync, ResultAsync } from "@onrails/result";
import {
  type Entity,
  EntitySchema,
  entityEmbeddingText,
  isSingleValuedRelationType,
  logger,
  mapWithConcurrency,
  planRelationSupersessions,
  type Relation,
  RelationSchema,
  retryOnTransientDbError,
  toBatches,
  toError,
  tryAsync,
} from "@renkonos/core";
import type { InferenceProvider } from "@renkonos/inference";
import {
  closeSupersededRelations,
  evidence,
  findLiveRelationsForSubjects,
  getDb,
  type RelationSubjectKey,
  type Tx,
  upsertEntityRows,
  upsertRelationRows,
} from "@renkonos/storage";
import { sql } from "drizzle-orm";
import {
  buildLenientEntityLookup,
  normalizeEntityName,
  normalizeRelationType,
  resolveRelationEndpoint,
  spreadTemporalHint,
} from "./extraction-persist-internal";
import type { ExtractionResult } from "./extraction-types";

type EntityExt = ExtractionResult["entities"][number];
type RelationExt = ExtractionResult["relations"][number];
type EmbedTarget = { id: string; name: string; type: string };

/**
 * Persists a chunk's extracted entities, relations, and evidence rows in
 * a single Postgres transaction, then kicks off best-effort embedding
 * for any new entities.
 *
 * One transaction (vs. the previous two-batch shape) is the contract
 * `findChunksWithEvidence` relies on: "any evidence row for chunk X"
 * must imply "all evidence for chunk X landed". Without atomicity, a
 * failure between batches left chunks half-extracted but flagged as
 * done, permanently excluded from retries.
 *
 * The embedding step sits OUTSIDE the transaction — it's an LLM call
 * we don't want on the critical path, and the column is nullable so a
 * failed embed leaves a usable graph (resolution falls back to string
 * heuristics for that entity).
 *
 * The transaction retries on deadlock/serialization SQLSTATEs: batch
 * ingestion fans out many chunks whose extractions share entities, and
 * concurrent upserts can deadlock (issue #200). Safe because every write
 * here is an upsert or DO NOTHING insert — a re-run is idempotent.
 */
export function persistExtractedData(
  data: ExtractionResult,
  workspaceId: string,
  chunkId: string,
  inference: InferenceProvider,
): ResultAsync<void, Error> {
  const entitiesToUpsert = collectEntitiesToUpsert(data);

  return tryAsync(
    retryOnTransientDbError(
      () =>
        getDb().transaction(async (tx) => {
          const { entityMap, needsEmbedding } = await upsertEntitiesTx(
            tx,
            entitiesToUpsert,
            workspaceId,
            chunkId,
          );
          await upsertRelationsTx(
            tx,
            data.relations,
            entityMap,
            workspaceId,
            chunkId,
          );
          return { needsEmbedding };
        }),
      {
        onRetry: (sqlState, attempt) =>
          logger.warn(
            { workspaceId, chunkId, sqlState, attempt },
            "extraction: transient db error, retrying persist transaction",
          ),
      },
    ),
  )
    .mapErr(toError)
    .andThen(({ needsEmbedding }) =>
      needsEmbedding.length === 0
        ? okAsync(undefined)
        : ResultAsync.fromSafePromise(
            embedEntitiesBestEffort(inference, workspaceId, needsEmbedding),
          ),
    );
}

/**
 * Identifies every entity name the chunk needs persisted, including those
 * only mentioned in relations — those get a placeholder "Unknown" type so
 * the relation can resolve to a real row.
 */
function collectEntitiesToUpsert(
  data: ExtractionResult,
): Map<string, EntityExt> {
  // Relation endpoints become placeholder "Unknown" entities; a real entity
  // of the same name must override its placeholder. `keyBy` is last-wins, so
  // the real entities are ordered AFTER the placeholders.
  const placeholders: EntityExt[] = data.relations.flatMap((r) => [
    { name: r.fromName, type: "Unknown" as const, metadata: {} },
    { name: r.toName, type: "Unknown" as const, metadata: {} },
  ]);
  const merged = V.keyBy((e) => e.name, [...placeholders, ...data.entities]);
  return new Map(Object.entries(merged));
}

/**
 * Upserts each entity via the canonical storage helper (natural-key
 * conflict, aliases preserved) and writes the chunk-evidence row. Returns
 * the resolved entity map for the relation pass and the subset that needs
 * a post-commit embedding pass (rows without an embedding vector —
 * re-extracting an already-embedded entity is a no-op).
 */
type EntityGroup = { candidate: Entity; names: string[] };

/** lower(name) — the (workspace_id, lower(name)) conflict key, case-folded. */
const lowerNameKey = (name: string): string =>
  normalizeEntityName(name).toLowerCase();

/**
 * Folds case-variant candidates onto one lower(name) group. A multi-row
 * upsert aborts if two VALUES rows share the conflict target, so case
 * duplicates ("Anthropic" / "anthropic") must collapse in JS first. The fold
 * reproduces the CASE SETs: first-seen name is the display casing, a real type
 * overrides "Unknown", non-empty metadata overrides {}.
 */
function groupEntitiesByLowerName(
  toUpsert: Map<string, EntityExt>,
  workspaceId: string,
): Map<string, EntityGroup> {
  const groups = new Map<string, EntityGroup>();
  for (const ext of toUpsert.values()) {
    const key = lowerNameKey(ext.name);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        candidate: {
          id: crypto.randomUUID(),
          workspaceId,
          name: normalizeEntityName(ext.name),
          type: ext.type,
          aliases: [],
          metadata: ext.metadata,
        },
        names: [ext.name],
      });
      continue;
    }
    if (ext.type !== "Unknown") group.candidate.type = ext.type;
    if (Object.keys(ext.metadata).length > 0)
      group.candidate.metadata = ext.metadata;
    group.names.push(ext.name);
  }
  return groups;
}

async function upsertEntitiesTx(
  tx: Tx,
  toUpsert: Map<string, EntityExt>,
  workspaceId: string,
  chunkId: string,
): Promise<{ entityMap: Map<string, Entity>; needsEmbedding: EmbedTarget[] }> {
  const entityMap = new Map<string, Entity>();
  const needsEmbedding: EmbedTarget[] = [];

  const groups = [...groupEntitiesByLowerName(toUpsert, workspaceId).values()];
  const upserted = await upsertEntityRows(
    tx,
    groups.map((g) => EntitySchema.parse(g.candidate)),
  );

  // RETURNING order isn't guaranteed to follow VALUES; key results by lower(name).
  const byKey = new Map(
    upserted.map((r) => [lowerNameKey(r.entity.name), r] as const),
  );

  const evidenceRows: (typeof evidence.$inferInsert)[] = [];
  for (const group of groups) {
    const result = byKey.get(lowerNameKey(group.candidate.name));
    if (!result) {
      throw new Error(
        `entity upsert: no row returned for ${group.candidate.name}`,
      );
    }
    const { entity, hasEmbedding } = result;
    // Every original name (incl. case-variants) resolves to the canonical row.
    for (const name of group.names) entityMap.set(name, entity);
    if (!hasEmbedding) {
      needsEmbedding.push({
        id: entity.id,
        name: entity.name,
        type: entity.type,
      });
    }
    evidenceRows.push({
      id: crypto.randomUUID(),
      workspaceId,
      entityId: entity.id,
      chunkId,
      metadata: {},
    });
  }

  // Re-extracting a chunk re-mentions the same entity; the partial
  // unique index dedupes, DO NOTHING keeps the re-run idempotent.
  if (evidenceRows.length > 0) {
    await tx.insert(evidence).values(evidenceRows).onConflictDoNothing();
  }

  return { entityMap, needsEmbedding };
}

/**
 * Upserts each relation against its resolved endpoints via the canonical
 * storage helper, writing the chunk-evidence row. Endpoint names are matched
 * exactly, then via an unambiguous case/whitespace-insensitive fallback;
 * a relation whose endpoint still resolves to nothing is dropped, but the
 * drop is logged (with chunk and names) so the data loss is observable
 * instead of silent.
 */
async function upsertRelationsTx(
  tx: Tx,
  rels: ReadonlyArray<RelationExt>,
  entityMap: Map<string, Entity>,
  workspaceId: string,
  chunkId: string,
): Promise<void> {
  const lenient = buildLenientEntityLookup(entityMap);

  // Resolve endpoints, drop-and-log the unresolvable, and dedupe survivors by
  // natural key: two VALUES rows on the same (from_id, to_id, type) would abort
  // the multi-row upsert. The merge reproduces the per-row ON CONFLICT chain —
  // GREATEST confidence, last-defined temporal window, last metadata.
  const byKey = new Map<string, Relation>();
  for (const ext of rels) {
    const fromEntity = resolveRelationEndpoint(
      ext.fromName,
      entityMap,
      lenient,
    );
    const toEntity = resolveRelationEndpoint(ext.toName, entityMap, lenient);
    if (!fromEntity || !toEntity) {
      logger.warn(
        {
          workspaceId,
          chunkId,
          type: ext.type,
          fromName: ext.fromName,
          toName: ext.toName,
          fromResolved: Boolean(fromEntity),
          toResolved: Boolean(toEntity),
        },
        "extraction: dropped relation with unresolved endpoint",
      );
      continue;
    }

    // weight omitted — new edges default to RELATION_WEIGHT.BASELINE via
    // the schema default; feedback adjusts it post-extraction. confidence
    // defaults to 0.7 when the model didn't supply one (or supplied an
    // invalid value); temporal hints are parsed from ISO strings only when
    // present.
    const candidate = RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: fromEntity.id,
      toId: toEntity.id,
      type: normalizeRelationType(ext.type),
      ...(ext.confidence !== undefined ? { confidence: ext.confidence } : {}),
      ...spreadTemporalHint("validFrom", ext.validFrom),
      ...spreadTemporalHint("validTo", ext.validTo),
      metadata: ext.metadata,
    });
    const key = `${candidate.fromId} ${candidate.toId} ${candidate.type}`;
    const prev = byKey.get(key);
    byKey.set(key, prev ? mergeRelationCandidate(prev, candidate) : candidate);
  }

  const toUpsert = [...byKey.values()];
  if (toUpsert.length === 0) return;

  const persisted = await upsertRelationRows(tx, toUpsert);

  // Same idempotency contract as the entity-evidence insert above.
  await tx
    .insert(evidence)
    .values(
      persisted.map((relation) => ({
        id: crypto.randomUUID(),
        workspaceId,
        relationId: relation.id,
        chunkId,
        metadata: {},
      })),
    )
    .onConflictDoNothing();

  await reconcileSingleValuedTx(tx, persisted, workspaceId, chunkId);
}

/**
 * Closes edges this chunk's assertions superseded (#252).
 *
 * Extraction sees one chunk at a time, so "I moved to Lisbon" arrives with no
 * knowledge of the `lives_in Berlin` edge an earlier chunk wrote. Without this
 * pass both edges stay open and every current-state read reports two homes.
 *
 * Runs inside the persist transaction, immediately after the upsert: the read
 * of live edges must see this chunk's own writes, and a superseded edge that
 * outlived a rolled-back insert would be closed against an assertion that
 * doesn't exist. Only `(fromId, type)` subjects this chunk actually touched
 * are reloaded, and only single-valued predicates are considered — the
 * planner drops the rest, so the query is skipped entirely for the common
 * multi-valued case.
 */
async function reconcileSingleValuedTx(
  tx: Tx,
  persisted: readonly Relation[],
  workspaceId: string,
  chunkId: string,
): Promise<void> {
  const bySubject = V.keyBy(
    (s: RelationSubjectKey) => `${s.fromId} ${s.type}`,
    persisted
      .filter((r) => isSingleValuedRelationType(r.type))
      .map((r) => ({ fromId: r.fromId, type: r.type })),
  );
  const subjects = Object.values(bySubject);
  if (subjects.length === 0) return;

  const live = await findLiveRelationsForSubjects(tx, workspaceId, subjects);
  const closures = planRelationSupersessions(live);
  if (closures.length === 0) return;

  logger.info(
    { workspaceId, chunkId, closed: closures.length },
    "extraction: closed superseded single-valued relations",
  );
  await closeSupersededRelations(tx, workspaceId, closures);
}

/**
 * Merges two candidates for the same natural key, mirroring the per-row
 * ON CONFLICT fold: max confidence, last-defined temporal bound (undefined
 * doesn't clobber a prior value), last metadata; weight/id keep the first.
 */
const mergeRelationCandidate = (prev: Relation, next: Relation): Relation => ({
  ...prev,
  confidence: Math.max(prev.confidence, next.confidence),
  validFrom: next.validFrom ?? prev.validFrom,
  validTo: next.validTo ?? prev.validTo,
  metadata: next.metadata,
});

type EmbedEntityTarget = {
  id: string;
  name: string;
  type: string;
};

type EntityVector = { id: string; vector: number[] };

/** Concurrent embed batches in flight; mirrors the extraction concurrency default. */
const ENTITY_EMBED_CONCURRENCY = 4;

/** Entities per `embedBatch` call + UPDATE; mirrors the chunk embed batch default. */
const ENTITY_EMBED_BATCH_SIZE = 32;

/** pgvector text literal — same encoding as the schema's `vector` toDriver. */
const toVectorLiteral = (vector: number[]): string => `[${vector.join(",")}]`;

const embedOptions = (model: string | undefined) =>
  model ? { model } : undefined;

/**
 * Per-entity fallback when a batch call fails, so one bad input can't void
 * the batch. Failures are logged and dropped.
 */
async function embedEachEntity(
  inference: InferenceProvider,
  workspaceId: string,
  batch: EmbedEntityTarget[],
  model: string | undefined,
): Promise<EntityVector[]> {
  const vectors: EntityVector[] = [];
  for (const { id, name, type } of batch) {
    const result = await inference.embed(
      entityEmbeddingText(name, type),
      embedOptions(model),
    );
    if (isOk(result)) {
      vectors.push({ id, vector: result.value });
    } else {
      logger.warn(
        { entityId: id, workspaceId, err: result.error.message },
        "extraction: entity embed failed (column stays null)",
      );
    }
  }
  return vectors;
}

async function embedEntityBatch(
  inference: InferenceProvider,
  workspaceId: string,
  batch: EmbedEntityTarget[],
  model: string | undefined,
): Promise<EntityVector[]> {
  const result = await inference.embedBatch(
    batch.map(({ name, type }) => entityEmbeddingText(name, type)),
    embedOptions(model),
  );
  if (isOk(result) && result.value.length === batch.length) {
    return batch.flatMap(({ id }, i) => {
      const vector = result.value[i];
      return vector ? [{ id, vector }] : [];
    });
  }
  logger.warn(
    {
      workspaceId,
      entities: batch.length,
      err: isErr(result)
        ? result.error.message
        : `embedBatch returned ${result.value.length} vectors`,
    },
    "extraction: entity embed batch failed; embedding one by one",
  );
  return embedEachEntity(inference, workspaceId, batch, model);
}

/** One `UPDATE … FROM (VALUES …)` for a batch's vectors. */
function writeEntityVectors(
  workspaceId: string,
  vectors: EntityVector[],
  model: string | undefined,
): ResultAsync<void, Error> {
  if (vectors.length === 0) return okAsync(undefined);
  const rows = sql.join(
    vectors.map(
      ({ id, vector }) =>
        sql`(${id}::uuid, ${toVectorLiteral(vector)}::vector)`,
    ),
    sql`, `,
  );
  return tryAsync(
    getDb()
      .execute(sql`
        UPDATE entities AS e
        SET embedding = v.embedding,
            embedding_model = ${model ?? null},
            updated_at = now()
        FROM (VALUES ${rows}) AS v(id, embedding)
        WHERE e.id = v.id AND e.workspace_id = ${workspaceId}
      `)
      .then(() => undefined),
  );
}

/**
 * Embeds each entity's `<name> (<type>)` and writes the vectors: one
 * `embedBatch` + one UPDATE per batch of {@link ENTITY_EMBED_BATCH_SIZE}.
 * Best-effort — a failed batch call falls back to per-entity embeds, and
 * every failure is logged and swallowed, never thrown into the caller.
 *
 * Exposed so the re-embed backfill can reuse it without instantiating
 * ExtractionService.
 */
export async function embedEntitiesBestEffort(
  inference: InferenceProvider,
  workspaceId: string,
  targets: EmbedEntityTarget[],
): Promise<void> {
  // Resolve the corpus embedding model once and record it per row, so a later
  // default-model change can target stale entities for re-embedding (#116)
  // instead of silently cross-comparing vectors from different models.
  const modelResult = inference.getDefaultEmbeddingModel();
  const model = isOk(modelResult) ? modelResult.value : undefined;

  // Bound the fan-out: re-embed passes a whole workspace's entities.
  await mapWithConcurrency(
    toBatches(targets, ENTITY_EMBED_BATCH_SIZE),
    ENTITY_EMBED_CONCURRENCY,
    async (batch) => {
      const vectors = await embedEntityBatch(
        inference,
        workspaceId,
        batch,
        model,
      );
      await writeEntityVectorsBestEffort(workspaceId, vectors, model);
    },
  );
}

/**
 * One UPDATE per batch; when it fails (e.g. one vector of a wrong dimension),
 * retry row by row so the bad row can't void the rest.
 */
async function writeEntityVectorsBestEffort(
  workspaceId: string,
  vectors: EntityVector[],
  model: string | undefined,
): Promise<void> {
  const written = await writeEntityVectors(workspaceId, vectors, model);
  if (isOk(written)) return;
  if (vectors.length === 1) {
    logger.warn(
      { workspaceId, entityId: vectors[0]?.id, err: written.error.message },
      "extraction: entity embedding update failed",
    );
    return;
  }
  logger.warn(
    { workspaceId, entities: vectors.length, err: written.error.message },
    "extraction: entity embedding batch update failed; writing one by one",
  );
  for (const v of vectors)
    await writeEntityVectorsBestEffort(workspaceId, [v], model);
}
