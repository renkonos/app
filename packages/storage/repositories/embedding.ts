import { errAsync, okAsync, type ResultAsync } from "@onrails/result";
import {
  type CorpusModel,
  EMBEDDING_DIMENSION,
  type Embedding,
  EmbeddingSchema,
  tryAsync,
} from "@renkonos/core";
import { and, sql as drizzleSql, eq, inArray, notInArray } from "drizzle-orm";
import {
  HNSW_EF_SEARCH,
  parseRows,
  Repository,
  withValidated,
} from "../repo-kit";
import { artifacts, chunks, embeddings } from "../schema";
import {
  type ArtifactScopeFilter,
  artifactScopeSql,
  hasArtifactScope,
} from "./artifact-scope";

type EmbeddingSimilarityMatch = { chunkId: string; distance: number };

/** How long a workspace's `corpusModels` read is reused before re-querying. */
export const CORPUS_MODELS_TTL_MS = 30_000;

type CorpusModelsEntry = { models: CorpusModel[]; expiresAt: number };

/** Loads a workspace's corpus models from the database. */
type CorpusModelsLoad = () => ResultAsync<CorpusModel[], Error>;

export type CorpusModelsCache = {
  get(
    workspaceId: string,
    load: CorpusModelsLoad,
  ): ResultAsync<CorpusModel[], Error>;
  /** Drop one workspace's entry, or every entry when called bare. */
  invalidate(workspaceId?: string): void;
};

/**
 * Per-workspace TTL cache for `corpusModels`, which every search reads
 * before embedding the query (#116). Only non-empty results are cached:
 * an empty corpus is a free query and the read most likely to go stale
 * (first ingest). A load that races an `invalidate` is not stored, so an
 * invalidation is never undone by an in-flight read. In-process only —
 * writers in another process (the ingestion worker) are bounded by the TTL.
 */
export const createCorpusModelsCache = (
  ttlMs: number = CORPUS_MODELS_TTL_MS,
  now: () => number = Date.now,
): CorpusModelsCache => {
  const entries = new Map<string, CorpusModelsEntry>();
  const generations = new Map<string, number>();
  let epoch = 0;
  const stamp = (workspaceId: string) =>
    `${epoch}:${generations.get(workspaceId) ?? 0}`;

  return {
    get(workspaceId, load) {
      const hit = entries.get(workspaceId);
      if (hit && hit.expiresAt > now()) return okAsync(hit.models);
      const before = stamp(workspaceId);
      return load().tap((models) => {
        if (models.length > 0 && stamp(workspaceId) === before) {
          entries.set(workspaceId, { models, expiresAt: now() + ttlMs });
        }
      });
    },
    invalidate(workspaceId) {
      if (workspaceId === undefined) {
        epoch += 1;
        entries.clear();
        return;
      }
      generations.set(workspaceId, (generations.get(workspaceId) ?? 0) + 1);
      entries.delete(workspaceId);
    },
  };
};

const corpusModelsCache = createCorpusModelsCache();

/**
 * Invalidation hook for the `corpusModels` cache. This repository's own
 * writes call it; anything else that adds or removes embeddings in-process
 * (artifact/workspace deletes cascade) should call it too — or accept up to
 * {@link CORPUS_MODELS_TTL_MS} of staleness.
 */
export const invalidateCorpusModels = (workspaceId?: string): void =>
  corpusModelsCache.invalidate(workspaceId);

/**
 * Lets an index scan go on when the filters remove too many rows. pgvector 1.0
 * does this by default and 0.8 does not. Older versions reject the setting and
 * abort the transaction, so it is guarded by version. The relaxed mode is safe
 * because `searchSimilar` sorts its candidates again. The scan stops after about
 * 20,000 rows (`hnsw.max_scan_tuples`), so a rare scope can still return fewer
 * rows than the limit.
 */
const ENABLE_ITERATIVE_SCAN = drizzleSql`
  SELECT set_config('hnsw.iterative_scan', 'relaxed_order', true)
  FROM pg_extension
  WHERE extname = 'vector'
    AND string_to_array(substring(extversion from '^[0-9]+[.][0-9]+'), '.')::int[] >= ARRAY[0, 8]
`;

const invalidateWorkspacesOf = (written: readonly Embedding[]): void => {
  for (const workspaceId of new Set(written.map((e) => e.workspaceId))) {
    invalidateCorpusModels(workspaceId);
  }
};

export class EmbeddingRepository extends Repository {
  create(embedding: Embedding): ResultAsync<void, Error> {
    return withValidated(
      () => EmbeddingSchema.parse(embedding),
      (validated) =>
        tryAsync(
          this.db
            .insert(embeddings)
            .values(validated)
            .then(() => undefined),
        ).map(() => invalidateCorpusModels(validated.workspaceId)),
    );
  }

  createMany(embeddingsList: Embedding[]): ResultAsync<void, Error> {
    return withValidated(
      () => embeddingsList.map((e) => EmbeddingSchema.parse(e)),
      (validated) =>
        tryAsync(
          this.db
            .insert(embeddings)
            .values(validated)
            .then(() => undefined),
        ).map(() => invalidateWorkspacesOf(validated)),
    );
  }

  findByChunkId(
    chunkId: string,
    workspaceId: string,
  ): ResultAsync<Embedding[], Error> {
    return tryAsync(
      this.db.query.embeddings.findMany({
        where: and(
          eq(embeddings.chunkId, chunkId),
          eq(embeddings.workspaceId, workspaceId),
        ),
      }),
    ).andThen(parseRows((row) => EmbeddingSchema.parse(row)));
  }

  /**
   * Replaces the affected chunks' vectors atomically — the re-embed
   * backfill's (#163) per-batch write. One transaction: insert the new rows,
   * then delete every other row for those chunk ids. A crash or embed failure
   * before this call leaves old vectors untouched, and the same-tx delete
   * means old and new vectors never coexist observably. Insert-first is safe
   * because `embeddings` has no uniqueness on (chunk_id, model); the
   * id-exclusion delete also covers a forced re-embed at the same model.
   * No-op on an empty list.
   */
  replaceByChunkIds(
    newEmbeddings: Embedding[],
    workspaceId: string,
  ): ResultAsync<void, Error> {
    return newEmbeddings.length === 0
      ? okAsync(undefined)
      : withValidated(
          () => newEmbeddings.map((e) => EmbeddingSchema.parse(e)),
          (validated) =>
            tryAsync(
              this.db.transaction(async (tx) => {
                await tx.insert(embeddings).values(validated);
                await tx.delete(embeddings).where(
                  and(
                    eq(embeddings.workspaceId, workspaceId),
                    inArray(
                      embeddings.chunkId,
                      validated.map((e) => e.chunkId),
                    ),
                    notInArray(
                      embeddings.id,
                      validated.map((e) => e.id),
                    ),
                  ),
                );
              }),
            ).map(() => invalidateCorpusModels(workspaceId)),
        );
  }

  /**
   * Which models actually produced this workspace's vectors, count-descending
   * — the authoritative input to `resolveActiveEmbeddingModel` (#116). Reading
   * the corpus rather than trusting config is the whole point: config can drift
   * after ingest, the stored rows cannot.
   *
   * The grouped count scans every embedding row in the workspace, so it is
   * served from a short per-workspace cache ({@link CORPUS_MODELS_TTL_MS});
   * this repository's writes invalidate it ({@link invalidateCorpusModels}).
   */
  corpusModels(workspaceId: string): ResultAsync<CorpusModel[], Error> {
    return corpusModelsCache.get(workspaceId, () =>
      tryAsync(
        this.db
          .select({
            model: embeddings.model,
            count: drizzleSql<number>`count(*)::int`,
          })
          .from(embeddings)
          .where(eq(embeddings.workspaceId, workspaceId))
          .groupBy(embeddings.model)
          .orderBy(drizzleSql`count(*) DESC`),
      ),
    );
  }

  /**
   * Performs a similarity search using vector distance, scoped to the
   * embeddings written by `model` (the caller's current embedder) and
   * optionally to an artifact `scope` (type, creation window). Returns chunk
   * IDs and their distances.
   */
  searchSimilar(
    vector: number[],
    workspaceId: string,
    model: string,
    limit = 10,
    scope?: ArtifactScopeFilter,
  ): ResultAsync<EmbeddingSimilarityMatch[], Error> {
    if (vector.length !== EMBEDDING_DIMENSION) {
      return errAsync(
        new Error(
          `searchSimilar: query vector has ${vector.length} dimensions; expected ${EMBEDDING_DIMENSION}. Choose a ${EMBEDDING_DIMENSION}-dim embedding model or migrate the vector schema.`,
        ),
      );
    }

    // The artifact scope joins chunks->artifacts only when it narrows
    // something, so the unscoped (common) case stays a single-table scan —
    // mirrors chunkRepo.searchLexical. The predicates run inside the
    // candidate CTE, before `LIMIT`, so a filtered-out row can't consume a
    // candidate slot that a matching but more distant row needed.
    const scopeJoin = hasArtifactScope(scope)
      ? drizzleSql`
          INNER JOIN ${chunks} ON ${chunks.id} = ${embeddings.chunkId}
            AND ${chunks.workspaceId} = ${embeddings.workspaceId}
          INNER JOIN ${artifacts} ON ${artifacts.id} = ${chunks.artifactId}
            AND ${artifacts.workspaceId} = ${chunks.workspaceId}
        `
      : drizzleSql``;
    const scopeFilter = artifactScopeSql(scope);

    // pgvector distance operator <=> is for cosine distance. The scan settings
    // must be set in the same transaction as the query. DISTINCT ON collapses a
    // chunk with >1 embedding (mid-re-embed backfill window) to its nearest
    // row before the outer LIMIT, so it can't occupy multiple result ranks;
    // the `model` predicate already excludes the stale-model row in the
    // common case, so this only bites same-model duplicates.
    return tryAsync(
      this.db.transaction(async (tx) => {
        await tx.execute(
          drizzleSql.raw(`SET LOCAL hnsw.ef_search = ${HNSW_EF_SEARCH}`),
        );
        await tx.execute(ENABLE_ITERATIVE_SCAN);
        return tx.execute(drizzleSql`
          WITH candidates AS (
            SELECT ${embeddings.chunkId} AS chunk_id,
              ${embeddings.vector} <=> ${JSON.stringify(vector)}::vector AS distance
            FROM ${embeddings}
            ${scopeJoin}
            WHERE ${embeddings.workspaceId} = ${workspaceId}
              AND ${embeddings.model} = ${model}
              ${scopeFilter}
            ORDER BY distance ASC
            LIMIT ${limit}
          ),
          deduped AS (
            SELECT DISTINCT ON (chunk_id) chunk_id, distance
            FROM candidates
            ORDER BY chunk_id, distance ASC
          )
          SELECT chunk_id, distance FROM deduped
          ORDER BY distance ASC
          LIMIT ${limit}
        `);
      }),
    ).map((rows) =>
      Array.from(rows as Iterable<Record<string, unknown>>).map((row) => ({
        chunkId: String(row.chunk_id),
        distance: Number(row.distance),
      })),
    );
  }
}
