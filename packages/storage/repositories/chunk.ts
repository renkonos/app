import { okAsync, type ResultAsync } from "@onrails/result";
import {
  type ArtifactSummary,
  ArtifactSummarySchema,
  type Chunk,
  ChunkSchema,
  tryAsync,
} from "@renkonos/core";
import {
  and,
  count,
  eq,
  getTableColumns,
  gt,
  gte,
  inArray,
  lte,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import {
  parseRowOrNull,
  parseRows,
  Repository,
  withValidated,
} from "../repo-kit";
import { artifacts, chunks } from "../schema";
import { type ArtifactScopeFilter, artifactScopeSql } from "./artifact-scope";
import { orJoinQuery } from "./lexical-query";

/**
 * Every chunk column except the generated `content_tsv` — a tsvector no
 * domain consumer reads (lexical search queries it in SQL), but which
 * `select({ chunk: chunks })` would ship and parse for every candidate.
 */
const { contentTsv: _contentTsv, ...chunkColumns } = getTableColumns(chunks);
export const hydratedChunkColumns = chunkColumns;

/** Row shape returned by `findManyWithArtifact` — see that method. */
export type ChunkWithArtifact = {
  chunk: Chunk;
  artifact: ArtifactSummary;
};

/**
 * Per-chunk extraction is retried on every re-ingest/re-extract while its
 * status is `failed`. After this many attempts a chunk flips to terminal
 * `needs_review` so a genuinely-unparseable ("poison") chunk stops being
 * hammered forever; a force re-extract resets it for a manual retry.
 */
export const MAX_EXTRACTION_ATTEMPTS = 3;

/**
 * SQL for the post-increment retry-cap decision used by
 * `markExtractionFailed`: once `attemptsCol` (already incremented) would
 * reach `cap`, the chunk flips to terminal `needs_review`; otherwise it
 * stays `failed` for another retry pass.
 */
const nextExtractionStatusSql = (
  attemptsCol: SQLWrapper,
  cap: number = MAX_EXTRACTION_ATTEMPTS,
) =>
  sql`CASE WHEN ${attemptsCol} + 1 >= ${cap} THEN 'needs_review' ELSE 'failed' END`;

/** Work-list query for the re-embed backfill; see `findForReembed`. */
type FindForReembedOptions = {
  targetModel?: string;
  limit: number;
  /**
   * Id cursor (`id > afterId`) for the `targetModel`-less (force) scan: that
   * work set never shrinks — every chunk always matches — so pagination must
   * advance by id. The `targetModel` path drains at a fixed offset instead,
   * as chunks leave the set once they gain their target-model row.
   */
  afterId?: string;
};

/**
 * Shared "still needs embedding" predicate for `findForReembed` and
 * `countForReembed` — a chunk needs it if no `embeddings` row exists yet
 * for `targetModel`, or unconditionally (`TRUE`) when no model is given
 * (full forced re-embed).
 */
const needsReembedSql = (targetModel?: string) =>
  targetModel
    ? sql`NOT EXISTS (SELECT 1 FROM embeddings e WHERE e.chunk_id = ${chunks.id} AND e.model = ${targetModel})`
    : sql`TRUE`;

type ChunkProgressCounts = {
  chunksTotal: number;
  chunksEmbedded: number;
  chunksEmbeddingFailed: number;
  chunksExtracted: number;
  chunksExtractionFailed: number;
  chunksExtractionNeedsReview: number;
};

/**
 * Raw row shape of the `countProgressByArtifactId` aggregate. Postgres
 * `COUNT(*)` comes back as `bigint`, which drivers may serialize as a
 * string or number depending on size — both are accepted here.
 */
type ChunkProgressRawRow = {
  total: string | number | null;
  embedded: string | number | null;
  embedding_failed: string | number | null;
  extracted: string | number | null;
  extraction_failed: string | number | null;
  extraction_needs_review: string | number | null;
};

/**
 * A missing row (no aggregate returned) is treated the same as all-zero
 * counts, not an error — matches the pre-refactor behavior and keeps this
 * distinct from `parseFirstRowOr`, which would fail on a missing row.
 */
const toChunkProgressCounts = (
  row: ChunkProgressRawRow | undefined,
): ChunkProgressCounts => ({
  chunksTotal: Number(row?.total ?? 0),
  chunksEmbedded: Number(row?.embedded ?? 0),
  chunksEmbeddingFailed: Number(row?.embedding_failed ?? 0),
  chunksExtracted: Number(row?.extracted ?? 0),
  chunksExtractionFailed: Number(row?.extraction_failed ?? 0),
  chunksExtractionNeedsReview: Number(row?.extraction_needs_review ?? 0),
});

export type ChunkTelemetryRow = {
  chunkId: string;
  chunkIndex: number;
  embeddingStatus: string;
  extractionStatus: string;
  embeddingError: string | null;
  extractionError: string | null;
  embeddingDurationMs: number | null;
  extractionDurationMs: number | null;
  embeddingProvider: string | null;
  embeddingModel: string | null;
  extractionProvider: string | null;
  extractionModel: string | null;
};

type ChunkMarkProviderModel = {
  provider?: string;
  model?: string;
};

type ChunkLexicalMatch = { chunkId: string; score: number };

/** Raw row shape returned by the `searchLexical` full-text query. */
type ChunkLexicalRawRow = { chunk_id: unknown; score: unknown };

const parseLexicalRow = (row: ChunkLexicalRawRow): ChunkLexicalMatch => {
  if (typeof row.chunk_id !== "string" && typeof row.chunk_id !== "number") {
    throw new Error(
      `searchLexical: unexpected chunk_id value ${JSON.stringify(row.chunk_id)}`,
    );
  }
  const score = Number(row.score);
  if (Number.isNaN(score)) {
    throw new Error(
      `searchLexical: unexpected score value ${JSON.stringify(row.score)}`,
    );
  }
  return { chunkId: String(row.chunk_id), score };
};

export class ChunkRepository extends Repository {
  create(chunk: Chunk): ResultAsync<void, Error> {
    return withValidated(
      () => ChunkSchema.parse(chunk),
      (validated) =>
        tryAsync(
          this.db
            .insert(chunks)
            .values(validated)
            .then(() => undefined),
        ),
    );
  }

  createMany(chunksList: Chunk[]): ResultAsync<void, Error> {
    return withValidated(
      () => chunksList.map((c) => ChunkSchema.parse(c)),
      (validated) =>
        tryAsync(
          this.db
            .insert(chunks)
            .values(validated)
            .then(() => undefined),
        ),
    );
  }

  /**
   * Chunks in a workspace that lack an embedding at `targetModel` — the work
   * list for the re-embed backfill (#163). A chunk drops out of this set once
   * it has a row in `embeddings` with `model = targetModel`, so the backfill
   * can loop `findForReembed` → embed → repeat at a fixed offset 0 until it
   * returns empty, without offset pagination drifting under concurrent writes.
   * Pass no `targetModel` to select every chunk (a full forced re-embed),
   * paginating with `afterId` since that set never shrinks.
   */
  findForReembed(
    workspaceId: string,
    opts: FindForReembedOptions,
  ): ResultAsync<Chunk[], Error> {
    return tryAsync(
      this.db.query.chunks.findMany({
        where: and(
          eq(chunks.workspaceId, workspaceId),
          needsReembedSql(opts.targetModel),
          opts.afterId ? gt(chunks.id, opts.afterId) : undefined,
        ),
        orderBy: (chunks, { asc }) => [asc(chunks.id)],
        limit: opts.limit,
      }),
    ).andThen(parseRows((row) => ChunkSchema.parse(row)));
  }

  /** Count of chunks still needing a `targetModel` embedding (see findForReembed). */
  countForReembed(
    workspaceId: string,
    targetModel?: string,
  ): ResultAsync<number, Error> {
    return tryAsync(
      this.db
        .select({ value: count() })
        .from(chunks)
        .where(
          and(
            eq(chunks.workspaceId, workspaceId),
            needsReembedSql(targetModel),
          ),
        )
        .then((rows) => Number(rows[0]?.value ?? 0)),
    );
  }

  findById(id: string, workspaceId: string): ResultAsync<Chunk | null, Error> {
    return tryAsync(
      this.db.query.chunks.findFirst({
        where: and(eq(chunks.id, id), eq(chunks.workspaceId, workspaceId)),
      }),
    ).andThen(parseRowOrNull((row) => ChunkSchema.parse(row)));
  }

  findByArtifactId(
    artifactId: string,
    workspaceId: string,
  ): ResultAsync<Chunk[], Error> {
    return tryAsync(
      this.db.query.chunks.findMany({
        where: and(
          eq(chunks.artifactId, artifactId),
          eq(chunks.workspaceId, workspaceId),
        ),
        orderBy: (chunks, { asc }) => [asc(chunks.index)],
      }),
    ).andThen(parseRows((row) => ChunkSchema.parse(row)));
  }

  /**
   * Ordered slice of an artifact's chunks by index (inclusive bounds).
   * Range filtering happens in SQL so reading chunks 3–5 of a 500-chunk
   * artifact never hydrates the other 495.
   */
  countByArtifactId(
    artifactId: string,
    workspaceId: string,
  ): ResultAsync<number, Error> {
    return tryAsync(
      this.db
        .select({ value: count() })
        .from(chunks)
        .where(
          and(
            eq(chunks.artifactId, artifactId),
            eq(chunks.workspaceId, workspaceId),
          ),
        )
        .then((rows) => rows[0]?.value ?? 0),
    );
  }

  findByArtifactIdRange(
    artifactId: string,
    workspaceId: string,
    fromIndex: number,
    toIndex: number,
  ): ResultAsync<Chunk[], Error> {
    return tryAsync(
      this.db.query.chunks.findMany({
        where: and(
          eq(chunks.artifactId, artifactId),
          eq(chunks.workspaceId, workspaceId),
          gte(chunks.index, fromIndex),
          lte(chunks.index, toIndex),
        ),
        orderBy: (chunks, { asc }) => [asc(chunks.index)],
      }),
    ).andThen(parseRows((row) => ChunkSchema.parse(row)));
  }

  /**
   * Hydrates chunks + their artifact summary in a single joined query —
   * replaces the per-candidate two-hop hydration (2N round trips for N
   * candidates: findById(chunk) then findById(artifact)). Only the
   * artifact fields consumers actually read are selected, never
   * `content` — that can be MBs and search hydration only needs
   * id/title/type/metadata/createdAt. Likewise the chunk side omits the
   * generated `content_tsv` (see {@link hydratedChunkColumns}). Inner join is safe: a chunk's
   * artifact always exists (FK, no orphan chunks). Order is not
   * guaranteed to match `chunkIds`; callers that need the original
   * (e.g. fusion-ranked) order must re-sort by chunk id themselves.
   */
  findManyWithArtifact(
    chunkIds: string[],
    workspaceId: string,
  ): ResultAsync<ChunkWithArtifact[], Error> {
    return chunkIds.length === 0
      ? okAsync([])
      : tryAsync(
          this.db
            .select({
              chunk: hydratedChunkColumns,
              artifact: {
                id: artifacts.id,
                title: artifacts.title,
                type: artifacts.type,
                metadata: artifacts.metadata,
                createdAt: artifacts.createdAt,
                occurredAt: artifacts.occurredAt,
              },
            })
            .from(chunks)
            .innerJoin(
              artifacts,
              and(
                eq(artifacts.id, chunks.artifactId),
                eq(artifacts.workspaceId, chunks.workspaceId),
              ),
            )
            .where(
              and(
                eq(chunks.workspaceId, workspaceId),
                inArray(chunks.id, chunkIds),
              ),
            ),
        ).andThen(
          parseRows((row) => ({
            chunk: ChunkSchema.parse(row.chunk),
            artifact: ArtifactSummarySchema.parse(row.artifact),
          })),
        );
  }

  deleteByArtifactId(
    artifactId: string,
    workspaceId: string,
  ): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .delete(chunks)
        .where(
          and(
            eq(chunks.artifactId, artifactId),
            eq(chunks.workspaceId, workspaceId),
          ),
        )
        .then(() => undefined),
    );
  }

  /**
   * Stamps the embedding start time and provider/model on a single chunk
   * just before the embed call. `markEmbedded` later computes the duration
   * from this timestamp using the DB clock.
   */
  markEmbeddingStarted(
    chunkId: string,
    workspaceId: string,
    opts: ChunkMarkProviderModel = {},
  ): ResultAsync<void, Error> {
    const now = new Date();
    return tryAsync(
      this.db
        .update(chunks)
        .set({
          embeddingStartedAt: now,
          embeddingProvider: opts.provider ?? null,
          embeddingModel: opts.model ?? null,
        })
        .where(and(eq(chunks.id, chunkId), eq(chunks.workspaceId, workspaceId)))
        .then(() => undefined),
    );
  }

  /**
   * Marks chunks as successfully embedded. Bulk update; bumps
   * `embedding_attempts` so retry tooling can see the lifetime count.
   * Pair with embeddingRepo.createMany on the same chunkIds — the order
   * doesn't matter for correctness, but persisting embeddings first
   * means a crash between the two leaves chunks 'pending' rather than
   * lying about a vector that doesn't exist.
   */
  markEmbedded(
    chunkIds: string[],
    workspaceId: string,
    opts: ChunkMarkProviderModel = {},
  ): ResultAsync<void, Error> {
    if (chunkIds.length === 0) return okAsync(undefined);
    const now = new Date();
    return tryAsync(
      this.db
        .update(chunks)
        .set({
          embeddingStatus: "embedded",
          embeddingError: null,
          embeddingAttempts: sql`${chunks.embeddingAttempts} + 1`,
          embeddingFinishedAt: now,
          // Use the DB clock here, not the bound JS `now`: a Date interpolated
          // into a raw sql fragment serializes via Date.toString() (e.g.
          // "... (New Zealand Standard Time)"), which Postgres can't parse in
          // timestamp arithmetic — the UPDATE would throw.
          embeddingDurationMs: sql`GREATEST(0, EXTRACT(EPOCH FROM (now() - ${chunks.embeddingStartedAt})) * 1000)::int`,
          ...(opts.provider ? { embeddingProvider: opts.provider } : {}),
          ...(opts.model ? { embeddingModel: opts.model } : {}),
        })
        .where(
          and(
            eq(chunks.workspaceId, workspaceId),
            inArray(chunks.id, chunkIds),
          ),
        )
        .then(() => undefined),
    );
  }

  /**
   * Marks chunks as failed-to-embed with the most recent error. Failed
   * chunks remain in the table — search just won't find them until a
   * retry job re-embeds and flips status back to 'embedded'.
   */
  markEmbeddingFailed(
    chunkIds: string[],
    errorMessage: string,
    workspaceId: string,
  ): ResultAsync<void, Error> {
    return chunkIds.length === 0
      ? okAsync(undefined)
      : tryAsync(
          this.db
            .update(chunks)
            .set({
              embeddingStatus: "failed",
              embeddingError: errorMessage,
              embeddingAttempts: sql`${chunks.embeddingAttempts} + 1`,
            })
            .where(
              and(
                eq(chunks.workspaceId, workspaceId),
                inArray(chunks.id, chunkIds),
              ),
            )
            .then(() => undefined),
        );
  }

  /**
   * Resets chunks to `pending` extraction state. Used by the dashboard's
   * force re-extract path so progress counters start from zero — without
   * this, re-running over already-extracted chunks would show
   * `extracted = total` from the first poll.
   */
  markExtractionPending(
    artifactId: string,
    workspaceId: string,
  ): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .update(chunks)
        .set({
          extractionStatus: "pending",
          extractionError: null,
        })
        .where(
          and(
            eq(chunks.workspaceId, workspaceId),
            eq(chunks.artifactId, artifactId),
          ),
        )
        .then(() => undefined),
    );
  }

  /**
   * Marks chunks as having had their entities/relations extracted into
   * the graph. Bumps `extraction_attempts` for retry telemetry. Mirrors
   * `markEmbedded` exactly.
   */
  markExtractionStarted(
    chunkId: string,
    workspaceId: string,
    opts: ChunkMarkProviderModel = {},
  ): ResultAsync<void, Error> {
    const now = new Date();
    return tryAsync(
      this.db
        .update(chunks)
        .set({
          extractionStartedAt: now,
          extractionProvider: opts.provider ?? null,
          extractionModel: opts.model ?? null,
        })
        .where(and(eq(chunks.id, chunkId), eq(chunks.workspaceId, workspaceId)))
        .then(() => undefined),
    );
  }

  markExtracted(
    chunkIds: string[],
    workspaceId: string,
    opts: ChunkMarkProviderModel = {},
  ): ResultAsync<void, Error> {
    if (chunkIds.length === 0) return okAsync(undefined);
    const now = new Date();
    return tryAsync(
      this.db
        .update(chunks)
        .set({
          extractionStatus: "extracted",
          extractionError: null,
          extractionAttempts: sql`${chunks.extractionAttempts} + 1`,
          extractionFinishedAt: now,
          // DB clock, not the bound JS `now` — see markEmbedded for why a Date
          // in a raw sql fragment breaks Postgres timestamp arithmetic.
          extractionDurationMs: sql`GREATEST(0, EXTRACT(EPOCH FROM (now() - ${chunks.extractionStartedAt})) * 1000)::int`,
          ...(opts.provider ? { extractionProvider: opts.provider } : {}),
          ...(opts.model ? { extractionModel: opts.model } : {}),
        })
        .where(
          and(
            eq(chunks.workspaceId, workspaceId),
            inArray(chunks.id, chunkIds),
          ),
        )
        .then(() => undefined),
    );
  }

  /**
   * Marks chunks as failed-to-extract. A `failed` chunk is retried on the
   * next ingest/re-extract; once it has failed `MAX_EXTRACTION_ATTEMPTS`
   * times it flips to terminal `needs_review` so the retry loop stops. The
   * status is decided in SQL against the post-increment attempt count so the
   * cap holds atomically without a read-back.
   */
  markExtractionFailed(
    chunkIds: string[],
    errorMessage: string,
    workspaceId: string,
  ): ResultAsync<void, Error> {
    return chunkIds.length === 0
      ? okAsync(undefined)
      : tryAsync(
          this.db
            .update(chunks)
            .set({
              extractionStatus: nextExtractionStatusSql(
                chunks.extractionAttempts,
              ),
              extractionError: errorMessage,
              extractionAttempts: sql`${chunks.extractionAttempts} + 1`,
            })
            .where(
              and(
                eq(chunks.workspaceId, workspaceId),
                inArray(chunks.id, chunkIds),
              ),
            )
            .then(() => undefined),
        );
  }

  /**
   * Per-artifact progress aggregate used by the dashboard while a job
   * is running. Single round-trip; counts both lifecycle columns so the
   * UI can show "embedded N/M" and "extracted N/M" without fetching
   * every chunk row.
   */
  listTelemetryByArtifactId(
    artifactId: string,
    workspaceId: string,
  ): ResultAsync<ChunkTelemetryRow[], Error> {
    return tryAsync(
      this.db
        .select({
          chunkId: chunks.id,
          chunkIndex: chunks.index,
          embeddingStatus: chunks.embeddingStatus,
          extractionStatus: chunks.extractionStatus,
          embeddingError: chunks.embeddingError,
          extractionError: chunks.extractionError,
          embeddingDurationMs: chunks.embeddingDurationMs,
          extractionDurationMs: chunks.extractionDurationMs,
          embeddingProvider: chunks.embeddingProvider,
          embeddingModel: chunks.embeddingModel,
          extractionProvider: chunks.extractionProvider,
          extractionModel: chunks.extractionModel,
        })
        .from(chunks)
        .where(
          and(
            eq(chunks.artifactId, artifactId),
            eq(chunks.workspaceId, workspaceId),
          ),
        )
        .orderBy(chunks.index),
    );
  }

  countProgressByArtifactId(
    artifactId: string,
    workspaceId: string,
  ): ResultAsync<ChunkProgressCounts, Error> {
    return tryAsync(
      this.db
        .execute(
          sql`
            SELECT
              COUNT(*) AS total,
              COUNT(*) FILTER (WHERE ${chunks.embeddingStatus} = 'embedded')
                AS embedded,
              COUNT(*) FILTER (WHERE ${chunks.embeddingStatus} = 'failed')
                AS embedding_failed,
              COUNT(*) FILTER (WHERE ${chunks.extractionStatus} = 'extracted')
                AS extracted,
              COUNT(*) FILTER (WHERE ${chunks.extractionStatus} = 'failed')
                AS extraction_failed,
              COUNT(*) FILTER (WHERE ${chunks.extractionStatus} = 'needs_review')
                AS extraction_needs_review
            FROM ${chunks}
            WHERE ${chunks.artifactId} = ${artifactId}
              AND ${chunks.workspaceId} = ${workspaceId}
          `,
        )
        .then((rows) => {
          const [row] = Array.from(rows as Iterable<ChunkProgressRawRow>);
          return toChunkProgressCounts(row);
        }),
    );
  }

  /**
   * Postgres full-text retrieval over chunk content plus artifact title.
   * This is the lexical half of hybrid search; SearchService fuses these
   * results with vector search using reciprocal rank fusion. The query is
   * rewritten to OR its terms rather than AND them — see {@link orJoinQuery}.
   */
  searchLexical(
    query: string,
    workspaceId: string,
    limit = 10,
    scope?: ArtifactScopeFilter,
  ): ResultAsync<ChunkLexicalMatch[], Error> {
    const tsQuery = sql`websearch_to_tsquery('english', ${orJoinQuery(query)})`;
    // Weighted document assembled from the STORED tsvector columns. Weights
    // apply at query time so a title hit (A) can outrank a body-only hit (B).
    const document = sql`
      setweight(${artifacts.titleTsv}, 'A') ||
      setweight(${chunks.contentTsv}, 'B')
    `;
    const rank = sql`ts_rank_cd(${document}, ${tsQuery}, 32)`;
    // Artifact-level narrowing (type, creation window) belongs here rather
    // than after hydration: `limit` is applied by relevance, so anything the
    // scope would have excluded is otherwise still occupying a candidate slot.
    const scopeFilter = artifactScopeSql(scope);
    // A chunk qualifies when its content OR its artifact title matches. Split
    // into a UNION rather than a single OR: an OR spanning the two joined
    // tables collapses to a join filter that reads every chunk, whereas each
    // leg here uses its own GIN index (idx_chunks_content_tsv /
    // idx_artifacts_title_tsv). The rank expression is identical in both legs,
    // so a chunk matching on both sides dedupes to one row via UNION.
    // Flag 32 = rank / (rank + 1) length normalization (bounds the score).
    const joinAndScope = sql`
      INNER JOIN ${artifacts}
        ON ${artifacts.id} = ${chunks.artifactId}
       AND ${artifacts.workspaceId} = ${chunks.workspaceId}
      WHERE ${chunks.workspaceId} = ${workspaceId}
    `;
    const statement = sql`
      SELECT chunk_id, score FROM (
        SELECT ${chunks.id} AS chunk_id, ${rank} AS score
        FROM ${chunks}
        ${joinAndScope}
          AND ${chunks.contentTsv} @@ ${tsQuery}
          ${scopeFilter}
        UNION
        SELECT ${chunks.id} AS chunk_id, ${rank} AS score
        FROM ${chunks}
        ${joinAndScope}
          AND ${artifacts.titleTsv} @@ ${tsQuery}
          ${scopeFilter}
      ) matches
      ORDER BY score DESC, chunk_id ASC
      LIMIT ${limit}
    `;

    return tryAsync(this.db.execute(statement))
      .map((rows) => Array.from(rows as Iterable<ChunkLexicalRawRow>))
      .andThen(parseRows(parseLexicalRow));
  }
}
