import {
  type Conversation,
  InferenceProviderSchema,
  type InferenceProviderType,
  type IngestionJobChildCounts,
  type IngestionJobStatus,
  type IngestionWarning,
  type Message,
  type WorkerHeartbeatMetadata,
  WorkspaceIdSchema,
} from "@renkonos/core";
import type { IngestionModelsErrorCode } from "@renkonos/ingestion";
import type {
  ArtifactStats,
  ArtifactTreeItem,
  ChunkTelemetryRow,
  ConversationSummary,
  ConversationWithMessages,
  PhaseDurationSummary,
  RepoGroup,
} from "@renkonos/storage";
import type { WebFetchErrorCode } from "@renkonos/web";
import { z } from "zod";
import type { ContextWindowSource } from "~/server/agent/context-window";
import type { RecentWebArtifact as DbRecentWebArtifact } from "~/server/db/web-artifact";
import type { GraphData } from "./graph-view";

export type AgentModelInfoDto = {
  provider: InferenceProviderType;
  modelId: string;
  knownBadToolCalling: boolean;
  /** Context window for the active model; null when no source supplied one. */
  contextLength: number | null;
  /**
   * Where {@link contextLength} came from. `"unknown"` means nothing knows the
   * window — the gauge drops its percentage and history compaction is off.
   */
  contextWindowSource: ContextWindowSource;
};

export type ArtifactDetail = {
  id: string;
  type: string;
  title: string;
  content: string;
  contentHash: string;
  metadata: object;
  /** Mime type of the persisted original file, when one exists (#196). */
  mimeType: string | null;
  /** Whether original bytes are downloadable via the raw-file serve route. */
  hasOriginal: boolean;
  createdAt: string;
  updatedAt: string;
};

export type EntityDetailRelation = {
  id: string;
  type: string;
  fromId: string;
  toId: string;
  targetName: string;
  direction: string;
};

export type EntityDetail = {
  id: string;
  name: string;
  type: string;
  workspaceId: string;
  aliases?: string[];
  createdAt?: string | null;
  updatedAt?: string | null;
  metadata?: object;
  relations: EntityDetailRelation[];
};

export type { ArtifactStats, ArtifactTreeItem, GraphData, RepoGroup };
export type RecentWebArtifact = DbRecentWebArtifact;

export type ConversationDto = Conversation;
export type ConversationSummaryDto = ConversationSummary;
export type ConversationWithMessagesDto = ConversationWithMessages;
export type MessageDto = Message;

export type MergeSuggestionDto = {
  source: { id: string; name: string; type: string };
  target: { id: string; name: string; type: string };
  confidence: number;
  reason: string;
};

export const IngestWebInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  url: z.string(),
  title: z.string().optional(),
  extractGraph: z.boolean().optional(),
  chunkSize: z.number().optional(),
  chunkOverlap: z.number().optional(),
  embeddingProvider: InferenceProviderSchema.optional(),
  embeddingModel: z.string().optional(),
});

export type IngestWebInput = z.infer<typeof IngestWebInputSchema>;

export type IngestWebSuccess = {
  ok: true;
  artifactId: string;
  title: string;
  url: string;
  durationMs: number;
  /** Approximate DB payload for this artifact and derived rows. */
  storageBytes: number;
  extractedGraph: boolean;
  stats: ArtifactStats;
  /**
   * `true` when the call collided with a prior ingestion of the same
   * (workspace_id, content_hash) and short-circuited. Embedding + graph
   * extraction were skipped because they already ran (or attempted to)
   * on the original ingest. The dashboard can render a "Already ingested"
   * variant of the success card.
   */
  resumed: boolean;
  /**
   * Non-fatal advisories. Empty array on a clean run; populated when
   * partial-persist embedding caught failures or graph extraction errored.
   */
  warnings: IngestionWarning[];
};

/**
 * Structured error payload from ingestWeb. The dashboard uses `code` to
 * pick code-aware copy and decide whether to show a retry affordance;
 * `message` is the raw technical detail surfaced under a "Show details"
 * disclosure for diagnostic purposes.
 */
export type IngestWebFailureError = {
  code: WebFetchErrorCode | "ingest_failed";
  message: string;
  retryable: boolean;
};

export type IngestWebFailure = {
  ok: false;
  error: IngestWebFailureError;
};

export type IngestWebResult = IngestWebSuccess | IngestWebFailure;

export type EnqueueIngestWebSuccess = {
  ok: true;
  jobId: string;
  status: IngestionJobStatus;
  deduped: boolean;
};

export type EnqueueIngestWebValidationError = {
  ok: false;
  error: {
    code: IngestionModelsErrorCode;
    message: string;
  };
};

export type EnqueueIngestWebResult =
  | EnqueueIngestWebSuccess
  | EnqueueIngestWebValidationError;

export const IngestionJobKeyInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  jobId: z.string(),
});

export type GetIngestionJobInput = z.infer<typeof IngestionJobKeyInputSchema>;

export const ListIngestionJobsInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  limit: z.number().optional(),
});

export type ListIngestionJobsInput = z.infer<
  typeof ListIngestionJobsInputSchema
>;

export type CancelIngestionJobInput = z.infer<
  typeof IngestionJobKeyInputSchema
>;

/**
 * Per-chunk lifecycle counts for an in-flight job. Derived from the
 * chunks table on each poll, so it stays accurate across worker
 * crashes/restarts (the columns are persisted, not in-memory). Only
 * populated once the job has an associated artifact (`artifact_id`
 * column on `ingestion_jobs` is set early, before embedding starts).
 */
export type IngestionJobProgressWarning = {
  code: string;
  message: string;
  severity: "info" | "warning" | "error";
  chunkIndex?: number;
};

export type IngestionJobProgress = {
  chunksTotal: number;
  chunksEmbedded: number;
  chunksEmbeddingFailed: number;
  chunksExtracted: number;
  chunksExtractionFailed: number;
  chunksExtractionNeedsReview: number;
  chunksPending: number;
  heartbeat: WorkerHeartbeatMetadata | null;
  phaseSummary: PhaseDurationSummary[];
  chunkRows: ChunkTelemetryRow[];
  slowestChunks: ChunkTelemetryRow[];
  failedChunks: ChunkTelemetryRow[];
  observabilityWarnings: IngestionJobProgressWarning[];
};

export type IngestionJobResult =
  | {
      kind: "queued" | "running";
      jobId: string;
      url: string;
      title?: string;
      extractGraph: boolean;
      createdAtMs: number;
      startedAtMs: number | null;
      /** Queued jobs for this profile ahead of this job in FIFO-ish order. */
      queueAheadCount?: number;
      /** Job `runAfter` timestamp (ms). */
      runAfterMs?: number;
      /**
       * Chunk-level progress for the in-flight artifact. Null while the
       * job hasn't yet produced an artifact (e.g. still in the fetch
       * phase for a web ingestion).
       */
      progress: IngestionJobProgress | null;
    }
  | {
      kind: "succeeded";
      jobId: string;
      result: IngestWebSuccess;
    }
  | {
      /** An expander job (e.g. git clone) that succeeded by enqueuing
       *  `childCount` child jobs — it has no artifact of its own. */
      kind: "expanded";
      jobId: string;
      /** Children enqueued at expansion time — a static snapshot. */
      childCount: number;
      /**
       * Live per-status rollup of those children, refreshed on every poll.
       * The expander row itself flips to `succeeded` the instant it fans
       * out, so without this the batch UI reports 100% while hundreds of
       * child jobs are still queued.
       */
      children: IngestionJobChildCounts;
    }
  | {
      kind: "failed" | "canceled";
      jobId: string;
      error: IngestWebFailureError;
    };

export type IngestionJobListItem = {
  jobId: string;
  status: IngestionJobStatus;
  url: string;
  title?: string;
  extractGraph: boolean;
  artifactId: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  warningCount: number;
  resumed: boolean;
  errorMessage: string | null;
  /** Approximate DB footprint for succeeded jobs with an artifact. */
  storageBytes?: number | null;
};

export const ExtractArtifactGraphInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  artifactId: z.string(),
  force: z.boolean().optional(),
});

export type ExtractArtifactGraphInput = z.infer<
  typeof ExtractArtifactGraphInputSchema
>;

/**
 * Response from kicking off graph extraction. The actual work runs
 * detached from the request — clients poll `getExtractionProgress` for
 * updates so there is no fetch-level timeout on the long-running LLM
 * fan-out.
 */
export type ExtractArtifactGraphResult =
  | {
      ok: true;
      kind: "started" | "already-running";
      startedAtMs: number;
    }
  | { ok: false; error: string };

export const ArtifactKeyInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  artifactId: z.string(),
});

export type GetExtractionProgressInput = z.infer<typeof ArtifactKeyInputSchema>;

export type ExtractionRunSummary = {
  artifactId: string;
  chunksTotal: number;
  chunksExtracted: number;
  chunksSkipped: number;
  durationMs: number;
};

/**
 * Chunk counts surfaced to the dashboard while a re-extraction is in
 * flight. Derived from `extraction_status` on the chunks table — the
 * same source of truth used by the extraction service's skip-criteria.
 */
export type ExtractionProgressCounts = {
  chunksTotal: number;
  chunksExtracted: number;
  chunksExtractionFailed: number;
};

/**
 * Snapshot of an artifact's extraction state. Combines the in-process
 * runner's lifecycle (`status`) with durable per-chunk progress so the
 * UI can render both "extraction is running" and "X/Y chunks done"
 * after a server restart without needing to remember the run itself.
 *
 * Status semantics:
 *  - `idle`: no run record. Progress counts come straight from
 *    extraction_status on chunks. After a server restart this is
 *    what we report even if a run had been in flight pre-restart.
 *  - `running`: workers are actively dispatching chunks. `canceling`
 *    is true once the user clicked Pause but in-flight calls haven't
 *    drained yet — UI should show "Pausing…" rather than "Running".
 *  - `succeeded` / `failed` / `canceled`: terminal states. `canceled`
 *    is reached when the run completed cleanly *after* an abort
 *    signal — partial progress is preserved for a later resume.
 */
export type ExtractionRunState =
  | {
      status: "idle";
      progress: ExtractionProgressCounts;
      stats: ArtifactStats;
    }
  | {
      status: "running" | "succeeded" | "failed" | "canceled";
      startedAtMs: number;
      finishedAtMs: number | null;
      force: boolean;
      summary: ExtractionRunSummary | null;
      errorMessage: string | null;
      title: string | null;
      /**
       * `true` while a run is still `"running"` but the abort signal
       * has fired. Lets the UI show a transient "Pausing…" state
       * before workers drain in-flight calls and the status flips to
       * `"canceled"`.
       */
      canceling: boolean;
      progress: ExtractionProgressCounts;
      stats: ArtifactStats;
    };

/**
 * Per-run snapshot used by the app-wide floating shelf to render
 * every active extraction across artifacts. Trimmed to just the
 * fields needed to identify the run + draw the progress bar — no
 * artifact stats, no terminal-state info.
 */
export type ActiveExtractionInfo = {
  workspaceId: string;
  artifactId: string;
  title: string | null;
  startedAtMs: number;
  force: boolean;
  canceling: boolean;
  progress: ExtractionProgressCounts;
};

/**
 * Queued/running ingestion jobs (any source: web, text, upload, git, …).
 * Powers the global floating shelf so agent `artifact_ingest*` and form
 * enqueue share the same long-running toast.
 */
export type ActiveIngestionInfo = {
  workspaceId: string;
  jobId: string;
  artifactId: string | null;
  title: string | null;
  status: "queued" | "running";
  extractGraph: boolean;
  startedAtMs: number;
  canceling: boolean;
};

export type CancelExtractionInput = z.infer<typeof ArtifactKeyInputSchema>;

export type CancelExtractionResult =
  | { ok: true; kind: "canceled" | "not-running"; startedAtMs?: number }
  | { ok: false; error: string };

export const BatchIngestWebInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  urls: z.array(z.string()),
  extractGraph: z.boolean().optional(),
  chunkSize: z.number().optional(),
  chunkOverlap: z.number().optional(),
  embeddingProvider: InferenceProviderSchema.optional(),
  embeddingModel: z.string().optional(),
});

export type BatchIngestWebInput = z.infer<typeof BatchIngestWebInputSchema>;

export const IngestGithubRepoInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  repoUrl: z.string(),
  ref: z.string().optional(),
  maxFiles: z.number().int().positive().max(1000).optional(),
  extractGraph: z.boolean().optional(),
  embeddingProvider: InferenceProviderSchema.optional(),
  embeddingModel: z.string().optional(),
});

export type IngestGithubRepoInput = z.infer<typeof IngestGithubRepoInputSchema>;

export type IngestGithubRepoResult =
  | {
      ok: true;
      owner: string;
      repo: string;
      ref: string;
      matched: number;
      truncated: boolean;
      results: BatchIngestItemResult[];
    }
  | { ok: false; error: { code: string; message: string } };

export const IngestGitRepoInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  repoUrl: z.string(),
  ref: z.string().optional(),
  maxFiles: z.number().int().positive().max(2000).optional(),
  excludeGlobs: z.array(z.string()).optional(),
  extractGraph: z.boolean().optional(),
  embeddingProvider: InferenceProviderSchema.optional(),
  embeddingModel: z.string().optional(),
});

export type IngestGitRepoInput = z.infer<typeof IngestGitRepoInputSchema>;

/** A git-clone repo ingest queues one expander job; result carries its id. */
export type IngestGitRepoResult =
  | { ok: true; jobId: string; status: IngestionJobStatus }
  | { ok: false; error: { code: string; message: string } };

export type BatchIngestItemResult =
  | {
      ok: true;
      url: string;
      jobId: string;
      status: IngestionJobStatus;
      deduped: boolean;
    }
  | { ok: false; url: string; message: string };

export type BatchIngestWebResult =
  | { ok: true; results: BatchIngestItemResult[] }
  | EnqueueIngestWebValidationError;

export type ArtifactLink = { url: string; text: string };
export type GetArtifactLinksInput = z.infer<typeof ArtifactKeyInputSchema>;
export type GetArtifactLinksResult = { links: ArtifactLink[] };

export const IngestTextInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  title: z.string().optional(),
  content: z.string(),
  extractGraph: z.boolean().optional(),
  embeddingProvider: InferenceProviderSchema.optional(),
  embeddingModel: z.string().optional(),
});

export type IngestTextInput = z.infer<typeof IngestTextInputSchema>;

/**
 * Re-ingest revised content into an existing artifact, in place (issue #26).
 * Targets `artifactId`; the worker replaces that artifact's content under
 * the same id rather than minting a duplicate.
 */
export const UpdateArtifactInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  artifactId: z.string(),
  content: z.string().min(1),
  title: z.string().optional(),
  extractGraph: z.boolean().optional(),
  embeddingProvider: InferenceProviderSchema.optional(),
  embeddingModel: z.string().optional(),
});

export type UpdateArtifactInput = z.infer<typeof UpdateArtifactInputSchema>;

export type UploadItemResult =
  | {
      ok: true;
      filename: string;
      jobId: string;
      status: IngestionJobStatus;
      deduped: boolean;
    }
  | { ok: false; filename: string; message: string };

export type UploadArtifactsResult =
  | { ok: true; results: UploadItemResult[] }
  | EnqueueIngestWebValidationError;

export const CheckIngestionModelsInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  extractGraph: z.boolean().optional(),
});

export type CheckIngestionModelsInput = z.infer<
  typeof CheckIngestionModelsInputSchema
>;

/**
 * Pre-flight readiness for the ingest forms: runs the shared model resolver
 * WITHOUT enqueuing, so the UI can disable submit + show a "set models" hint
 * before the user fires a doomed job. `ready: true` when embedding (and
 * extraction, when `extractGraph`) resolve.
 */
export type IngestionModelReadiness =
  | { ready: true }
  | {
      ready: false;
      code: IngestionModelsErrorCode;
      message: string;
    };
