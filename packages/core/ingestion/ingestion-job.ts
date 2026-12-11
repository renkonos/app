import { z } from "zod";
import { OccurredAtSourceSchema } from "../domain/artifact";
import { nullableDate, nullableString, nullableUuid } from "../lib/schema-kit";
import { InferenceProviderSchema } from "../llm/inference-provider";
import { WorkerHeartbeatMetadataSchema } from "./ingestion-job-events";

export const IngestionWarningSchema = z.union([
  z.object({
    code: z.literal("embedding_partial"),
    message: z.string(),
    failedChunks: z.number().int().nonnegative(),
    totalChunks: z.number().int().nonnegative(),
  }),
  /**
   * Some chunks succeeded extraction, some failed. The artifact is
   * still valid; failed chunks are flagged in `chunks.extraction_status`
   * and will be retried on the next ingest of the same artifact.
   */
  z.object({
    code: z.literal("extraction_partial"),
    message: z.string(),
    failedChunks: z.number().int().nonnegative(),
    totalChunks: z.number().int().nonnegative(),
  }),
  z.object({
    code: z.literal("extraction_failed"),
    message: z.string(),
  }),
  z.object({
    code: z.literal("aborted"),
    message: z.string(),
  }),
  /**
   * The artifact ingested fine but copying its original PDF/Markdown bytes
   * to durable storage (or recording sourcePath/mimeType) failed. Non-fatal:
   * search works; only the "view original" affordance is missing.
   */
  z.object({
    code: z.literal("original_persist_failed"),
    message: z.string(),
  }),
  /** One or more repo files failed to enqueue as child `text` jobs. */
  z.object({
    code: z.literal("git_expander_enqueue_failed"),
    message: z.string(),
    failedCount: z.number().int().nonnegative(),
    totalFiles: z.number().int().nonnegative(),
  }),
  /** Repo had more matching files than `maxFiles`; the rest were skipped. */
  z.object({
    code: z.literal("git_expander_truncated"),
    message: z.string(),
    matched: z.number().int().nonnegative(),
    collected: z.number().int().nonnegative(),
  }),
  /** One or more zip entries failed to enqueue as child `upload` jobs. */
  z.object({
    code: z.literal("zip_expander_enqueue_failed"),
    message: z.string(),
    failedCount: z.number().int().nonnegative(),
    totalFiles: z.number().int().nonnegative(),
  }),
  /** Archive had more matching entries than `maxFiles`; the rest were skipped. */
  z.object({
    code: z.literal("zip_expander_truncated"),
    message: z.string(),
    matched: z.number().int().nonnegative(),
    collected: z.number().int().nonnegative(),
  }),
  /**
   * Entries rejected for reasons other than the maxFiles cap: zip-slip path
   * traversal, decompression-bomb-sized entries, or a disallowed extension.
   */
  z.object({
    code: z.literal("zip_expander_rejected_entries"),
    message: z.string(),
    rejected: z.number().int().nonnegative(),
  }),
]);

export type IngestionWarning = z.infer<typeof IngestionWarningSchema>;

/** Model/chunking knobs shared by every ingestion job kind. */
const IngestionJobInputBaseSchema = z.object({
  embeddingModel: z.string().optional(),
  completionModel: z.string().optional(),
  extractionModel: z.string().optional(),
  extractionProvider: InferenceProviderSchema.optional(),
  extractGraph: z.boolean().default(false),
  chunkSize: z.number().int().positive().optional(),
  chunkOverlap: z.number().int().nonnegative().optional(),
});

export const WebIngestionJobInputSchema = IngestionJobInputBaseSchema.extend({
  kind: z.literal("web"),
  url: z.string().url(),
  title: z.string().optional(),
  /**
   * Extra provenance merged into the artifact metadata (e.g. HTTP repo
   * ingest sets `repo` + `path` so the sources tree can nest files).
   */
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const TextIngestionJobInputSchema = IngestionJobInputBaseSchema.extend({
  kind: z.literal("text"),
  title: z.string(),
  type: z.string(),
  content: z.string(),
  metadata: z.record(z.string(), z.unknown()).default({}),
  /**
   * Event time carried in from the expander that minted this child — the git
   * expander passes the cloned commit's author date (issue #250). Content
   * frontmatter still wins over a weaker signal; see `resolveOccurredAt`.
   */
  occurredAt: z.coerce.date().optional(),
  occurredAtSource: OccurredAtSourceSchema.optional(),
});

export const UploadIngestionJobInputSchema = IngestionJobInputBaseSchema.extend(
  {
    kind: z.literal("upload"),
    /** Path to the staged bytes under the instance home; the worker extracts then deletes it. */
    uploadPath: z.string(),
    filename: z.string(),
    mimeType: z.string(),
    byteSize: z.number().int().nonnegative(),
    title: z.string().optional(),
    /**
     * Extra provenance merged into the artifact's metadata, overriding the
     * default `source: "manual_upload"` tag. Set by expanders (zip) to tag
     * their children the same way the `git` expander tags its `text`
     * children — see `zipChildUploadInput`.
     */
    metadata: z.record(z.string(), z.unknown()).optional(),
    /**
     * Source file's last-modified time, when the client knew it (the browser
     * File API reports it). Becomes the artifact's event time under the
     * `file_mtime` provenance, unless a stronger signal like frontmatter
     * turns up in the content (issue #250).
     */
    lastModifiedAt: z.coerce.date().optional(),
  },
);

/**
 * Re-ingest revised content into an *existing* artifact, in place. Unlike
 * `text` (which mints a fresh artifact id), this targets `artifactId`: the
 * worker replaces that artifact's content, re-chunks/embeds/extracts under
 * the same id, and cascade-cleans the stale chunks/evidence plus any
 * entities orphaned by the removed evidence. Identity stays the artifact
 * id, so search + graph references survive the revision instead of forking
 * into a duplicate row. See issue #26.
 */
export const UpdateIngestionJobInputSchema = IngestionJobInputBaseSchema.extend(
  {
    kind: z.literal("update"),
    artifactId: z.uuid(),
    content: z.string(),
    title: z.string().optional(),
    type: z.string().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  },
);

/**
 * A git-clone repository ingestion. Unlike the other kinds this is an
 * *expander*: the worker clones the repo once, walks its tree, and
 * enqueues a `text` child job per file — so a `git` job produces no
 * artifact of its own (see the worker's expander branch). The model /
 * chunking knobs are inherited by every child job.
 */
export const GitIngestionJobInputSchema = IngestionJobInputBaseSchema.extend({
  kind: z.literal("git"),
  repoUrl: z.string(),
  ref: z.string().optional(),
  maxFiles: z.number().int().positive().max(2000).optional(),
  /** Glob patterns (matched against the repo-relative path); matches are skipped. */
  excludeGlobs: z.array(z.string()).optional(),
});

/**
 * A `.zip` archive ingestion — also an *expander*, mirroring `git`: the
 * worker reads the staged archive once, walks its entries, and enqueues an
 * `upload` child job per valid entry (entries are raw bytes, unlike git's
 * text-only files, so they flow through the same binary-capable upload
 * pipeline as a normal file upload).
 */
export const ZipIngestionJobInputSchema = IngestionJobInputBaseSchema.extend({
  kind: z.literal("zip"),
  /** Path to the staged archive bytes; the worker extracts then deletes it. */
  uploadPath: z.string(),
  filename: z.string(),
  byteSize: z.number().int().nonnegative(),
  maxFiles: z.number().int().positive().max(2000).optional(),
  /** Glob patterns (matched against the entry path within the archive); matches are skipped. */
  excludeGlobs: z.array(z.string()).optional(),
});

export const IngestionJobInputSchema = z.discriminatedUnion("kind", [
  WebIngestionJobInputSchema,
  TextIngestionJobInputSchema,
  UploadIngestionJobInputSchema,
  UpdateIngestionJobInputSchema,
  GitIngestionJobInputSchema,
  ZipIngestionJobInputSchema,
]);

export type IngestionJobInput = z.infer<typeof IngestionJobInputSchema>;
export type WebIngestionJobInput = z.infer<typeof WebIngestionJobInputSchema>;
export type TextIngestionJobInput = z.infer<typeof TextIngestionJobInputSchema>;
export type UploadIngestionJobInput = z.infer<
  typeof UploadIngestionJobInputSchema
>;
export type UpdateIngestionJobInput = z.infer<
  typeof UpdateIngestionJobInputSchema
>;
export type GitIngestionJobInput = z.infer<typeof GitIngestionJobInputSchema>;
export type ZipIngestionJobInput = z.infer<typeof ZipIngestionJobInputSchema>;

export const IngestionJobKindSchema = z.enum([
  "web",
  "text",
  "upload",
  "update",
  "git",
  "zip",
]);
export type IngestionJobKind = z.infer<typeof IngestionJobKindSchema>;

export const IngestionJobStatusSchema = z.enum([
  "queued",
  "running",
  "succeeded",
  "failed",
  "canceled",
]);
export type IngestionJobStatus = z.infer<typeof IngestionJobStatusSchema>;

/**
 * Live per-status rollup of an expander job's fanned-out children.
 * `total` counts the rows actually linked by `parent_job_id`, which can be
 * lower than the expander's own `childCount` when some children deduped
 * onto a pre-existing job (that job is owned by whoever enqueued it first,
 * so it is deliberately not reparented). Deriving `total` from the linked
 * rows rather than `childCount` is what lets the bar reach 100%.
 */
export type IngestionJobChildCounts = {
  total: number;
  queued: number;
  running: number;
  succeeded: number;
  failed: number;
  canceled: number;
};

export const EMPTY_CHILD_COUNTS: IngestionJobChildCounts = {
  total: 0,
  queued: 0,
  running: 0,
  succeeded: 0,
  failed: 0,
  canceled: 0,
};

/** True while any child of an expander is still queued or running. */
export const hasPendingChildren = (counts: IngestionJobChildCounts): boolean =>
  counts.queued + counts.running > 0;

export const IngestionJobSchema = z.object({
  id: z.uuid(),
  workspaceId: z.string(),
  kind: IngestionJobKindSchema,
  status: IngestionJobStatusSchema,
  input: IngestionJobInputSchema,
  requestHash: z.string(),
  artifactId: nullableUuid(),
  /**
   * Set on child jobs fanned out by a zip/git expander. See the
   * `ingestion_jobs.parent_job_id` column docs.
   */
  parentJobId: nullableUuid(),
  resumed: z.boolean().default(false),
  warnings: z.array(IngestionWarningSchema).default([]),
  errorCode: nullableString(),
  errorMessage: nullableString(),
  attempts: z.number().int().nonnegative().default(0),
  maxAttempts: z.number().int().positive().default(3),
  /**
   * Times this job was reclaimed after its lease expired (worker crashed or
   * stalled mid-run), tracked separately from `attempts` so a slow-but-alive
   * job that misses heartbeats isn't failed against the processing-failure
   * budget. See the sweep in ingestion-job-repository.
   */
  leaseReclaims: z.number().int().nonnegative().default(0),
  runAfter: z.date(),
  claimedBy: nullableString(),
  startedAt: nullableDate(),
  finishedAt: nullableDate(),
  /** Worker liveness. See ingestion_jobs.last_heartbeat_at column docs. */
  lastHeartbeatAt: nullableDate(),
  heartbeatMetadata: WorkerHeartbeatMetadataSchema.nullable().default(null),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type IngestionJob = z.infer<typeof IngestionJobSchema>;
