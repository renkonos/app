import { z } from "zod";
import {
  generatedUuid,
  metadataRecord,
  nullableCount,
  nullableDate,
  nullableString,
} from "../lib/schema-kit";
import { DEFAULT_WORKSPACE_ID } from "./workspace";

/**
 * Provenance of an artifact's event time, ordered most trustworthy first —
 * an explicit caller value beats metadata we parsed, which beats a filesystem
 * timestamp. Ingest picks the first signal available; a later pass may only
 * overwrite a weaker one.
 */
export const OCCURRED_AT_SOURCES = [
  "explicit",
  "frontmatter",
  "git_author",
  "http_published",
  "file_mtime",
] as const;

export const OccurredAtSourceSchema = z.enum(OCCURRED_AT_SOURCES);

export type OccurredAtSource = z.infer<typeof OccurredAtSourceSchema>;

/** Rank of a signal in {@link OCCURRED_AT_SOURCES}; lower wins. */
export const occurredAtSourceRank = (source: OccurredAtSource): number =>
  OCCURRED_AT_SOURCES.indexOf(source);

export const ArtifactSchema = z.object({
  id: generatedUuid(),
  workspaceId: z.uuid().default(DEFAULT_WORKSPACE_ID),
  type: z.string(),
  title: z.string(),
  content: z.string(),
  contentHash: z.string(),
  metadata: metadataRecord(),
  /**
   * Durable path of the original PDF/Markdown bytes under
   * `originalsDir()`, or null when no original was persisted (issue #196).
   */
  sourcePath: nullableString(),
  /** Mime type of the persisted original (`application/pdf` / `text/markdown`). */
  mimeType: nullableString(),
  /**
   * When the content is about, as opposed to `createdAt`, which is when it
   * was ingested (issue #250). Null when no signal was found; reads that ask
   * for event time coalesce to `createdAt` so the row still appears.
   */
  occurredAt: nullableDate(),
  /** Which signal produced {@link occurredAt}. See {@link OccurredAtSource}. */
  occurredAtSource: OccurredAtSourceSchema.nullable().default(null),
  createdAt: z.date().default(() => new Date()),
  updatedAt: z.date().default(() => new Date()),
});

export type Artifact = z.infer<typeof ArtifactSchema>;

/**
 * Artifact fields safe to hydrate alongside search/evidence results —
 * excludes `content` (can be MBs) and `contentHash`/`workspaceId`/`updatedAt`,
 * which no such hydration path reads. Keeps the multi-row joins those paths
 * run (e.g. chunk search hydration) from pulling artifact bodies over the
 * wire just to read title/type/metadata.
 */
export const ArtifactSummarySchema = ArtifactSchema.pick({
  id: true,
  title: true,
  type: true,
  metadata: true,
  createdAt: true,
  occurredAt: true,
});

export type ArtifactSummary = z.infer<typeof ArtifactSummarySchema>;

export const ChunkSchema = z.object({
  id: generatedUuid(),
  workspaceId: z.uuid(),
  artifactId: z.uuid(),
  content: z.string(),
  index: z.number().int().nonnegative(),
  metadata: metadataRecord(),
  /**
   * Embedding lifecycle — `pending` (just chunked), `embedded` (vector
   * persisted), or `failed` (last attempt errored; retriable). See
   * chunks.embedding_status in storage/schema.ts.
   */
  embeddingStatus: z.enum(["pending", "embedded", "failed"]).default("pending"),
  embeddingError: nullableString(),
  embeddingAttempts: z.number().int().nonnegative().default(0),
  /**
   * Graph-extraction lifecycle — `pending` (not yet attempted),
   * `extracted` (entities/relations/evidence persisted), `failed` (last
   * attempt errored; retriable), or `skipped` (caller declined). See
   * chunks.extraction_status in storage/schema.ts. Persisted progress
   * lets a worker resume from the last successful chunk after a crash.
   */
  extractionStatus: z
    .enum(["pending", "extracted", "failed", "needs_review", "skipped"])
    .default("pending"),
  extractionError: nullableString(),
  extractionAttempts: z.number().int().nonnegative().default(0),
  embeddingStartedAt: nullableDate(),
  embeddingFinishedAt: nullableDate(),
  extractionStartedAt: nullableDate(),
  extractionFinishedAt: nullableDate(),
  embeddingDurationMs: nullableCount(),
  extractionDurationMs: nullableCount(),
  embeddingProvider: nullableString(),
  embeddingModel: nullableString(),
  extractionProvider: nullableString(),
  extractionModel: nullableString(),
});

export type Chunk = z.infer<typeof ChunkSchema>;

/**
 * Matches the `vector(N)` column definition in `packages/storage/schema.ts`
 * (the custom `vector` drizzle type reads this constant, so `db:generate`
 * stays in lockstep). Set to 1024 for BGE-M3, the default embedding model.
 * To swap to a model of a different width: change this, then run
 * `db:retype-vectors` + `db:reembed` (#163).
 *
 * Validating dimension at the Zod boundary catches provider/model
 * mismatches BEFORE the row hits Postgres, where the failure mode is a
 * generic "dimension mismatch" that bubbles up as a batch-wide error
 * instead of attributing to a single bad chunk.
 */
export const EMBEDDING_DIMENSION = 1024;

export const EmbeddingSchema = z.object({
  id: generatedUuid(),
  workspaceId: z.uuid(),
  chunkId: z.uuid(),
  vector: z.array(z.number()).length(EMBEDDING_DIMENSION, {
    message: `vector must have exactly ${EMBEDDING_DIMENSION} dimensions`,
  }),
  model: z.string(),
});

export type Embedding = z.infer<typeof EmbeddingSchema>;
