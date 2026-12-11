import { V } from "@authaz/vorpal-ts/fn";
import { match } from "@onrails/pattern";
import { isErr, pipe } from "@onrails/result";
import { Railway } from "@onrails/result/railway";
import type {
  IngestionJobInput,
  IngestionJobStatus,
  WorkerHeartbeatMetadata,
} from "@renkonos/core";
import {
  EMPTY_CHILD_COUNTS,
  type IngestionJob,
  logger,
  toError,
} from "@renkonos/core";
import {
  type IngestionModelRequest,
  type IngestionModelsErrorCode,
  jobModelFields,
  type ResolvedIngestionModels,
} from "@renkonos/ingestion";
import type {
  ChunkRepository,
  IngestionJobEventRepository,
  IngestionJobRepository,
} from "@renkonos/storage";
import {
  githubHttpFileJobFields,
  listRepoFiles,
  parseMarkdownLinks,
  WEB_FETCH_ERROR_CODES,
  type WebFetchErrorCode,
} from "@renkonos/web";
import { createServerFn } from "@tanstack/react-start";
import { getDashboardServices } from "~/server/agent/services";
import { authMiddleware } from "~/server/middleware/session";
import { resolveModelsForWorkspace } from "~/server/services/resolve-models";
import {
  type ActiveExtractionInfo,
  type ActiveIngestionInfo,
  ArtifactKeyInputSchema,
  type BatchIngestItemResult,
  type BatchIngestWebInput,
  BatchIngestWebInputSchema,
  type BatchIngestWebResult,
  type CancelExtractionInput,
  type CancelExtractionResult,
  type CancelIngestionJobInput,
  type CheckIngestionModelsInput,
  CheckIngestionModelsInputSchema,
  type EnqueueIngestWebResult,
  type ExtractArtifactGraphInput,
  ExtractArtifactGraphInputSchema,
  type ExtractArtifactGraphResult,
  type ExtractionRunState,
  type GetArtifactLinksInput,
  type GetArtifactLinksResult,
  type GetExtractionProgressInput,
  type GetIngestionJobInput,
  type IngestGithubRepoInput,
  IngestGithubRepoInputSchema,
  type IngestGithubRepoResult,
  type IngestGitRepoInput,
  IngestGitRepoInputSchema,
  type IngestGitRepoResult,
  IngestionJobKeyInputSchema,
  type IngestionJobListItem,
  type IngestionJobProgress,
  type IngestionJobResult,
  type IngestionModelReadiness,
  type IngestTextInput,
  IngestTextInputSchema,
  type IngestWebFailureError,
  type IngestWebInput,
  IngestWebInputSchema,
  type ListIngestionJobsInput,
  ListIngestionJobsInputSchema,
  type UpdateArtifactInput,
  UpdateArtifactInputSchema,
} from "./dto";
import {
  cancelArtifactExtraction,
  getArtifactExtractionProgress,
  listActiveExtractions as listActiveExtractionsRunner,
  startArtifactExtraction,
} from "./extraction-runner";
import {
  buildIngestionObservabilityWarnings,
  maxInputCharsFromEvents,
  pickFailedChunks,
  pickSlowestChunks,
} from "./ingestion-observability";
import { unwrapOrThrow } from "./unwrap";

/**
 * Normalize a pasted/selected URL list: trim, drop blanks, keep only http(s),
 * and dedupe while preserving first-seen order. The enqueue path already
 * dedupes by content hash, but pruning here avoids spending a job slot (and a
 * round-trip) on obviously-bad or repeated entries.
 */
const dedupeUrls = (urls: string[]): string[] =>
  pipe(
    urls,
    V.map((raw: string) => raw.trim()),
    V.filter((url: string) => url.length > 0 && /^https?:\/\//i.test(url)),
    (clean: string[]) => V.distinct(clean),
  );

/** The trimmed string, or `fallback` when it's absent or blank. */
const trimmedOr = <F>(value: string | undefined, fallback: F): string | F =>
  value?.trim() || fallback;

type IngestFailureCode = IngestWebFailureError["code"];

const KNOWN_FAILURE_CODES: ReadonlySet<string> = new Set(WEB_FETCH_ERROR_CODES);

/**
 * Retryability as the dashboard presents it: transient network failures and
 * generic ingest/parse failures get a retry affordance; user-input and
 * classification failures don't.
 */
const FAILURE_RETRYABLE: Record<IngestFailureCode, boolean> = {
  fetch_failed: true,
  ingest_failed: true,
  parse_failed: true,
  forbidden: false,
  not_html: false,
  oversize: false,
  unknown: false,
};

/** `unknown` (and anything unrecognised) is surfaced as `ingest_failed`. */
const normalizeFailureCode = (code: string | null): IngestFailureCode =>
  code !== null && code !== "unknown" && KNOWN_FAILURE_CODES.has(code)
    ? (code as WebFetchErrorCode)
    : "ingest_failed";

function toFailureError(
  code: string | null,
  message: string | null,
): IngestWebFailureError {
  const normalizedCode = normalizeFailureCode(code);
  return {
    code: normalizedCode,
    message: message ?? "Unknown ingestion failure",
    retryable: FAILURE_RETRYABLE[normalizedCode],
  };
}

type EnqueuePreflightData = {
  workspaceId: string;
  embeddingModel?: string;
  embeddingProvider?: IngestionModelRequest["embeddingProvider"];
  extractGraph?: boolean;
};

type PreflightModelsResult =
  | { ok: true; models: ResolvedIngestionModels }
  | { ok: false; error: { code: IngestionModelsErrorCode; message: string } };

/**
 * Shared "resolve models → shape the early-return validation error" step.
 * Every enqueue path (single-job or fan-out) runs this first so a missing
 * embedding/extraction model is caught before any job is created.
 */
async function resolvePreflightModels(
  workspaceId: string,
  req: IngestionModelRequest,
): Promise<PreflightModelsResult> {
  const resolved = await resolveModelsForWorkspace(workspaceId, req);
  return resolved.ok
    ? { ok: true, models: resolved.models }
    : { ok: false, error: { code: resolved.code, message: resolved.message } };
}

/**
 * Single enqueue with model preflight: resolve → early-return the
 * validation error → enqueue the job built from the resolved models.
 */
async function enqueueWithPreflight(
  data: EnqueuePreflightData,
  buildInput: (models: ResolvedIngestionModels) => IngestionJobInput,
): Promise<EnqueueIngestWebResult> {
  const preflight = await resolvePreflightModels(data.workspaceId, data);
  if (!preflight.ok) return preflight;
  const { ingestionJobRepo } = await getDashboardServices();
  const { job, deduped } = await unwrapOrThrow(
    ingestionJobRepo.enqueue({
      workspaceId: data.workspaceId,
      input: buildInput(preflight.models),
    }),
  );
  return { ok: true, jobId: job.id, status: job.status, deduped };
}

export const enqueueIngestWeb = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: IngestWebInput) => IngestWebInputSchema.parse(data))
  .handler(
    async ({ data }): Promise<EnqueueIngestWebResult> =>
      enqueueWithPreflight(data, (models) => ({
        kind: "web",
        url: data.url,
        title: trimmedOr(data.title, undefined),
        extractGraph: data.extractGraph ?? false,
        chunkSize: data.chunkSize,
        chunkOverlap: data.chunkOverlap,
        ...jobModelFields(models),
      })),
  );

/**
 * Enqueue a pasted text/markdown note as a manual-upload artifact. Same
 * preflight + `kind:"text"` pipeline as web; content arrives inline so no
 * byte staging is needed.
 */
export const enqueueIngestText = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: IngestTextInput) => IngestTextInputSchema.parse(data))
  .handler(
    async ({ data }): Promise<EnqueueIngestWebResult> =>
      enqueueWithPreflight(data, (models) => ({
        kind: "text",
        title: trimmedOr(data.title, "Pasted note"),
        type: "markdown",
        content: data.content,
        metadata: { source: "manual_paste" },
        extractGraph: data.extractGraph ?? false,
        ...jobModelFields(models),
      })),
  );

/**
 * Re-ingest revised content into an existing artifact, in place (issue #26).
 * Same preflight + dedupe machinery as a text ingest, but emits a
 * `kind:"update"` job that replaces `artifactId`'s content under the same id
 * rather than minting a duplicate artifact. The worker re-chunks/embeds/
 * extracts and sweeps any entities orphaned by the replaced evidence.
 */
export const enqueueUpdateArtifact = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: UpdateArtifactInput) =>
    UpdateArtifactInputSchema.parse(data),
  )
  .handler(
    async ({ data }): Promise<EnqueueIngestWebResult> =>
      enqueueWithPreflight(data, (models) => ({
        kind: "update",
        artifactId: data.artifactId,
        content: data.content,
        title: trimmedOr(data.title, undefined),
        extractGraph: data.extractGraph ?? false,
        ...jobModelFields(models),
      })),
  );

/**
 * Enqueue many web URLs in one shot. Preflight runs ONCE against the shared
 * model resolver — if embedding (or extraction, when `extractGraph`) is unset
 * the whole batch is rejected before any job is created, so the UI can prompt
 * the user to pick models instead of half-enqueueing. After preflight each URL
 * is enqueued independently: a per-URL enqueue failure (e.g. malformed URL)
 * is captured as a row result rather than aborting the rest.
 */
export const enqueueIngestWebBatch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: BatchIngestWebInput) =>
    BatchIngestWebInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<BatchIngestWebResult> => {
    const preflight = await resolvePreflightModels(data.workspaceId, data);
    if (!preflight.ok) return preflight;

    const { ingestionJobRepo } = await getDashboardServices();
    const results = await enqueueWebUrls(
      ingestionJobRepo,
      data.workspaceId,
      dedupeUrls(data.urls).map((url) => ({ url })),
      preflight.models,
      {
        extractGraph: data.extractGraph,
        chunkSize: data.chunkSize,
        chunkOverlap: data.chunkOverlap,
      },
    );
    return { ok: true, results };
  });

/**
 * Enqueue a web-ingestion job per URL with already-resolved models. A
 * per-URL failure is captured as a row rather than aborting the rest.
 * Shared by the URL-batch and GitHub-repo enqueue paths.
 */
type EnqueueWebFile = {
  url: string;
  title?: string;
  metadata?: Record<string, unknown>;
};

type EnqueueWebOpts = {
  extractGraph?: boolean;
  chunkSize?: number;
  chunkOverlap?: number;
};

async function enqueueWebUrls(
  ingestionJobRepo: IngestionJobRepository,
  workspaceId: string,
  files: EnqueueWebFile[],
  models: ResolvedIngestionModels,
  opts: EnqueueWebOpts,
): Promise<BatchIngestItemResult[]> {
  const results: BatchIngestItemResult[] = [];
  for (const file of files) {
    const row = await ingestionJobRepo
      .enqueue({
        workspaceId,
        input: {
          kind: "web",
          url: file.url,
          title: file.title,
          metadata: file.metadata,
          extractGraph: opts.extractGraph ?? false,
          chunkSize: opts.chunkSize,
          chunkOverlap: opts.chunkOverlap,
          ...jobModelFields(models),
        },
      })
      .match<BatchIngestItemResult>(
        ({ job, deduped }) => ({
          ok: true,
          url: file.url,
          jobId: job.id,
          status: job.status,
          deduped,
        }),
        (error) => ({ ok: false, url: file.url, message: error.message }),
      );
    results.push(row);
  }
  return results;
}

/**
 * Enumerate a public GitHub repo's text/source files and enqueue a
 * web-ingestion job per file. Reuses the batch enqueue path (one job per
 * raw.githubusercontent.com URL) and the same per-workspace model
 * preflight, so the existing batch results rail renders the outcome.
 */
export const enqueueIngestGithubRepo = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: IngestGithubRepoInput) =>
    IngestGithubRepoInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<IngestGithubRepoResult> => {
    const preflight = await resolvePreflightModels(data.workspaceId, data);
    if (!preflight.ok) return preflight;

    const listed = await listRepoFiles(data.repoUrl, {
      ref: data.ref,
      maxFiles: data.maxFiles,
    });
    if (isErr(listed)) {
      return {
        ok: false,
        error: { code: "unknown", message: listed.error.message },
      };
    }
    const listing = listed.value;

    const { ingestionJobRepo } = await getDashboardServices();
    const results = await enqueueWebUrls(
      ingestionJobRepo,
      data.workspaceId,
      listing.files.map((f) => githubHttpFileJobFields(listing, f)),
      preflight.models,
      { extractGraph: data.extractGraph },
    );
    return {
      ok: true,
      owner: listing.owner,
      repo: listing.repo,
      ref: listing.ref,
      matched: listing.matched,
      truncated: listing.truncated,
      results,
    };
  });

/**
 * Queue a git-clone repo ingestion: one `git` expander job that the
 * worker clones and fans out into per-file `text` jobs. Returns the
 * expander job id immediately — no per-file results yet (children appear
 * in recent jobs as the worker processes them).
 */
export const enqueueIngestGitRepo = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: IngestGitRepoInput) => IngestGitRepoInputSchema.parse(data))
  .handler(
    async ({ data }): Promise<IngestGitRepoResult> =>
      enqueueWithPreflight(data, (models) => ({
        kind: "git",
        repoUrl: data.repoUrl,
        ref: data.ref,
        maxFiles: data.maxFiles,
        excludeGlobs: data.excludeGlobs,
        ...jobModelFields(models),
        extractGraph: data.extractGraph ?? false,
      })),
  );

/**
 * Parse outbound links from a previously-ingested web artifact's stored
 * markdown. Powers the "drill-down" batch source: the user picks which of an
 * article's links to follow-ingest. Readability already stripped nav/footer
 * chrome at ingest time, so the remaining links are the relevant ones.
 */
export const getArtifactLinks = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: GetArtifactLinksInput) =>
    ArtifactKeyInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<GetArtifactLinksResult> => {
    const { toolServices } = await getDashboardServices();
    const artifact = await toolServices.artifactRepo
      .findById(data.artifactId, data.workspaceId)
      .unwrapOr(null);
    if (!artifact) return { links: [] };
    const sourceUrl = artifact.metadata.url;
    return {
      links: parseMarkdownLinks(artifact.content, {
        exclude: typeof sourceUrl === "string" ? sourceUrl : undefined,
      }),
    };
  });

/**
 * Pre-flight model readiness for the ingest forms. Runs the shared resolver
 * WITHOUT enqueuing so the UI can proactively disable submit + surface a
 * "set models" hint, instead of only learning at enqueue time.
 */
export const checkIngestionModels = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: CheckIngestionModelsInput) =>
    CheckIngestionModelsInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<IngestionModelReadiness> => {
    const resolved = await resolveModelsForWorkspace(data.workspaceId, {
      extractGraph: data.extractGraph,
    });
    return resolved.ok
      ? { ready: true }
      : { ready: false, code: resolved.code, message: resolved.message };
  });

export const getIngestionJob = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: GetIngestionJobInput) =>
    IngestionJobKeyInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<IngestionJobResult | null> => {
    const { ingestionJobRepo, chunkRepo, eventRepo, settings } =
      await getDashboardServices();
    const job = await unwrapOrThrow(
      ingestionJobRepo.findById(data.jobId, data.workspaceId),
    );
    return formatJobAsResult(job, data.workspaceId, {
      ingestionJobRepo,
      chunkRepo,
      eventRepo,
      missingArtifactMessage:
        "Job succeeded without an artifact id. Storage state is inconsistent.",
      fetchProgress: true,
      extractionConcurrency: settings.inference.extraction?.concurrency,
    });
  });

type FormatJobOptions = {
  ingestionJobRepo: IngestionJobRepository;
  chunkRepo: ChunkRepository;
  eventRepo: IngestionJobEventRepository;
  missingArtifactMessage: string;
  /** When false, the queued/running arm always surfaces `progress: null`. */
  fetchProgress: boolean;
  extractionConcurrency?: number;
};

type IngestionJobWithStatus<S extends IngestionJobStatus> = IngestionJob & {
  status: S;
};
type ActiveIngestionJob = IngestionJobWithStatus<"queued" | "running">;
type SucceededIngestionJob = IngestionJobWithStatus<"succeeded">;
/**
 * `IngestionJob` distributed over its status union so `match` can narrow
 * per-status without per-arm casts. Equivalent to `IngestionJob` — the cast
 * in {@link formatJobAsResult} is sound.
 */
type IngestionJobByStatus = {
  [S in IngestionJobStatus]: IngestionJobWithStatus<S>;
}[IngestionJobStatus];

/** A display label + URL-ish identifier for a job, regardless of source kind. */
type IngestSourceLabel = { url: string; title: string };

function ingestSourceLabel(input: IngestionJob["input"]): IngestSourceLabel {
  switch (input.kind) {
    case "web":
      return { url: input.url, title: input.title ?? "Untitled Web Page" };
    case "text":
      return { url: input.title, title: input.title };
    case "upload":
      return { url: input.filename, title: input.title ?? input.filename };
    case "update":
      return {
        url: input.title ?? input.artifactId,
        title: input.title ?? "Updated artifact",
      };
    case "git":
      return { url: input.repoUrl, title: input.repoUrl };
    case "zip":
      return { url: input.filename, title: input.filename };
  }
}

async function formatJobAsResult(
  j: IngestionJob | null,
  workspaceId: string,
  opts: FormatJobOptions,
): Promise<IngestionJobResult | null> {
  if (!j) return null;
  const label = ingestSourceLabel(j.input);
  return match(j as IngestionJobByStatus)
    .withEither({ status: "queued" }, { status: "running" }, (job) =>
      formatActiveJob(job, workspaceId, label, opts),
    )
    .withEither({ status: "failed" }, { status: "canceled" }, (job) => ({
      kind: job.status,
      jobId: job.id,
      error: toFailureError(job.errorCode, job.errorMessage),
    }))
    .with({ status: "succeeded" }, (job) =>
      formatSucceededJob(job, workspaceId, label, opts),
    )
    .exhaustive();
}

async function formatActiveJob(
  job: ActiveIngestionJob,
  workspaceId: string,
  label: IngestSourceLabel,
  opts: FormatJobOptions,
): Promise<IngestionJobResult> {
  const queueAheadCount =
    job.status === "queued"
      ? await opts.ingestionJobRepo
          .countQueuedJobsAhead(job.id, workspaceId)
          .unwrapOr(0)
      : 0;
  // Progress is only meaningful once the artifact has been created
  // (chunks live under it). For a job still in the fetch phase,
  // artifactId is null and we surface progress as null instead of
  // fabricating zeros.
  const progress =
    opts.fetchProgress && job.artifactId
      ? await buildJobProgress(
          job.id,
          job.artifactId,
          workspaceId,
          job.heartbeatMetadata,
          job.input.extractGraph,
          job.input.extractionProvider ?? null,
          opts,
        )
      : null;
  return {
    kind: job.status,
    jobId: job.id,
    url: label.url,
    title: label.title,
    extractGraph: job.input.extractGraph,
    createdAtMs: job.createdAt.getTime(),
    startedAtMs: job.startedAt ? job.startedAt.getTime() : null,
    queueAheadCount,
    runAfterMs: job.runAfter.getTime(),
    progress,
  };
}

/**
 * Chunks not yet in a terminal state. Extraction terminals include
 * `needs_review` (failed past the retry cap) so a poison chunk doesn't keep
 * the bar perpetually "pending".
 */
function computeChunksPending(
  counts: Pick<
    IngestionJobProgress,
    | "chunksTotal"
    | "chunksEmbedded"
    | "chunksEmbeddingFailed"
    | "chunksExtracted"
    | "chunksExtractionFailed"
    | "chunksExtractionNeedsReview"
  >,
  extractGraph: boolean,
): number {
  const extractionTerminal = extractGraph
    ? counts.chunksExtracted +
      counts.chunksExtractionFailed +
      counts.chunksExtractionNeedsReview
    : 0;
  return Math.max(
    0,
    counts.chunksTotal -
      counts.chunksEmbedded -
      counts.chunksEmbeddingFailed -
      extractionTerminal,
  );
}

/**
 * The four progress inputs, fetched as one parallel round-trip. Kept as a
 * standalone helper so {@link buildJobProgress}'s single `fromPromise` step
 * stays a one-liner — the fan-out itself is still exactly one `Promise.all`.
 */
const fetchProgressInputs = (
  jobId: string,
  artifactId: string,
  workspaceId: string,
  opts: FormatJobOptions,
) =>
  Promise.all([
    opts.chunkRepo
      .countProgressByArtifactId(artifactId, workspaceId)
      .unwrapOr(null),
    opts.chunkRepo
      .listTelemetryByArtifactId(artifactId, workspaceId)
      .unwrapOr([]),
    opts.eventRepo.summarizePhaseDurations(jobId, workspaceId).unwrapOr([]),
    opts.eventRepo.listByJobId(jobId, workspaceId, 200).unwrapOr([]),
  ]).then(([counts, chunkRows, phaseSummary, events]) => ({
    counts,
    chunkRows,
    phaseSummary,
    events,
  }));

/**
 * Fetches the progress inputs as one parallel step, then derives the pure
 * presentation fields (slowest/failed chunks, observability warnings,
 * pending count) from that data.
 */
function buildJobProgress(
  jobId: string,
  artifactId: string,
  workspaceId: string,
  heartbeat: WorkerHeartbeatMetadata | null,
  extractGraph: boolean,
  extractionProvider: string | null,
  opts: FormatJobOptions,
): Promise<IngestionJobProgress | null> {
  return Railway.fromPromise(
    "fetched",
    () => fetchProgressInputs(jobId, artifactId, workspaceId, opts),
    toError,
  )
    .derive("slowestChunks", ({ fetched }) =>
      pickSlowestChunks(fetched.chunkRows),
    )
    .derive("failedChunks", ({ fetched }) =>
      pickFailedChunks(fetched.chunkRows),
    )
    .derive("observabilityWarnings", ({ fetched }) =>
      buildIngestionObservabilityWarnings({
        extractGraph,
        extractionConcurrency: opts.extractionConcurrency,
        extractionProvider,
        chunks: fetched.chunkRows,
        phaseSummary: fetched.phaseSummary,
        heartbeat,
        maxInputChars: maxInputCharsFromEvents(fetched.events),
      }),
    )
    .derive("chunksPending", ({ fetched }) =>
      fetched.counts ? computeChunksPending(fetched.counts, extractGraph) : 0,
    )
    .select(
      ({
        fetched,
        slowestChunks,
        failedChunks,
        observabilityWarnings,
        chunksPending,
      }): IngestionJobProgress | null =>
        fetched.counts
          ? {
              ...fetched.counts,
              chunksPending,
              heartbeat,
              phaseSummary: fetched.phaseSummary,
              chunkRows: fetched.chunkRows,
              slowestChunks,
              failedChunks,
              observabilityWarnings,
            }
          : null,
    )
    .unwrapOr(null);
}

async function formatSucceededJob(
  job: SucceededIngestionJob,
  workspaceId: string,
  label: IngestSourceLabel,
  opts: FormatJobOptions,
): Promise<IngestionJobResult> {
  // A git/zip expander job legitimately has no artifact — it succeeded by
  // enqueuing one child job per file/entry (count stashed in heartbeat).
  // Its own status says nothing about whether that fan-out has finished,
  // so the live child rollup rides along on every poll.
  if (job.input.kind === "git" || job.input.kind === "zip") {
    const children = await opts.ingestionJobRepo
      .countChildren(job.id, workspaceId)
      .unwrapOr(EMPTY_CHILD_COUNTS);
    return {
      kind: "expanded",
      jobId: job.id,
      childCount: job.heartbeatMetadata?.completedChunks ?? 0,
      children,
    };
  }
  if (!job.artifactId) {
    return {
      kind: "failed",
      jobId: job.id,
      error: {
        code: "ingest_failed",
        message: opts.missingArtifactMessage,
        retryable: false,
      },
    };
  }
  const { artifactRepo } = await getDashboardServices();
  const [stats, artifact, storageBytes] = await Promise.all([
    unwrapOrThrow(artifactRepo.stats(workspaceId, job.artifactId)),
    unwrapOrThrow(artifactRepo.findById(job.artifactId, workspaceId)),
    unwrapOrThrow(artifactRepo.storageBytes(workspaceId, job.artifactId)),
  ]);
  const durationMs =
    job.startedAt && job.finishedAt
      ? job.finishedAt.getTime() - job.startedAt.getTime()
      : 0;
  return {
    kind: "succeeded",
    jobId: job.id,
    result: {
      ok: true,
      artifactId: job.artifactId,
      title: artifact?.title || label.title,
      url: label.url,
      durationMs,
      storageBytes,
      extractedGraph: job.input.extractGraph,
      stats,
      resumed: job.resumed,
      warnings: job.warnings,
    },
  };
}

export const listIngestionJobs = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ListIngestionJobsInput) =>
    ListIngestionJobsInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<IngestionJobListItem[]> => {
    const { ingestionJobRepo, artifactRepo } = await getDashboardServices();
    const jobs = await unwrapOrThrow(
      ingestionJobRepo.listForWorkspace(data.workspaceId, data.limit ?? 10),
    );
    return Promise.all(
      jobs.map(async (job) => {
        const label = ingestSourceLabel(job.input);
        const storageBytes =
          job.status === "succeeded" && job.artifactId
            ? await artifactRepo
                .storageBytes(job.workspaceId, job.artifactId)
                .unwrapOr(null)
            : null;
        return {
          jobId: job.id,
          status: job.status,
          url: label.url,
          title: label.title,
          extractGraph: job.input.extractGraph,
          artifactId: job.artifactId,
          createdAt: job.createdAt.toISOString(),
          startedAt: job.startedAt?.toISOString() ?? null,
          finishedAt: job.finishedAt?.toISOString() ?? null,
          warningCount: job.warnings.length,
          resumed: job.resumed,
          errorMessage: job.errorMessage ?? null,
          storageBytes,
        };
      }),
    );
  });

/**
 * Returns queued/running ingestion jobs across workspaces. Powers the
 * global floating shelf so agent `artifact_ingest*` (usually without
 * extractGraph) and form/batch enqueue share the same toast card.
 */
export const listActiveIngestions = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async (): Promise<ActiveIngestionInfo[]> => {
    const { ingestionJobRepo } = await getDashboardServices();
    const jobs = await unwrapOrThrow(ingestionJobRepo.listActive(25));

    return jobs.flatMap((job): ActiveIngestionInfo[] =>
      job.status !== "queued" && job.status !== "running"
        ? []
        : [
            {
              workspaceId: job.workspaceId,
              jobId: job.id,
              artifactId: job.artifactId,
              title: ingestSourceLabel(job.input).title,
              status: job.status,
              extractGraph: job.input.extractGraph === true,
              startedAtMs: (job.startedAt ?? job.createdAt).getTime(),
              canceling: false,
            },
          ],
    );
  });

export const cancelIngestionJob = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: CancelIngestionJobInput) =>
    IngestionJobKeyInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<IngestionJobResult | null> => {
    const { ingestionJobRepo, chunkRepo, eventRepo } =
      await getDashboardServices();
    const job = await unwrapOrThrow(
      ingestionJobRepo.cancel(data.jobId, data.workspaceId),
    );
    return formatJobAsResult(job, data.workspaceId, {
      ingestionJobRepo,
      chunkRepo,
      eventRepo,
      missingArtifactMessage: "Canceled job has no associated artifact.",
      // Cancellation responses don't compute progress — the next poll
      // cycle (which lands on the canceled branch) will hide the card
      // anyway.
      fetchProgress: false,
    });
  });

/**
 * Kicks off graph re-extraction for an existing artifact's chunks and
 * returns immediately. The extraction itself runs detached from this
 * request, so the dashboard isn't bound by fetch / proxy timeouts on
 * artifacts with many chunks. Clients poll `getExtractionProgress` for
 * status and per-chunk progress.
 *
 * Idempotent at the request level: a second call while an extraction is
 * already in flight for the same `(workspaceId, artifactId)` returns
 * `kind: "already-running"` instead of starting a parallel run.
 *
 * NOTE: the synchronous `ingestWeb` server fn was removed when the
 * dashboard switched to enqueueIngestWeb + getIngestionJob polling. The
 * agent tool calls `ingestionService.ingestWeb` directly (via
 * @renkonos/agent-tools); it doesn't go through this module.
 */
export const extractArtifactGraph = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: ExtractArtifactGraphInput) =>
    ExtractArtifactGraphInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<ExtractArtifactGraphResult> => {
    try {
      const outcome = await startArtifactExtraction(
        data.workspaceId,
        data.artifactId,
        Boolean(data.force),
      );
      logger.info(
        {
          workspaceId: data.workspaceId,
          artifactId: data.artifactId,
          force: Boolean(data.force),
          outcome: outcome.kind,
        },
        "dashboard.extractArtifactGraph kicked off",
      );
      return {
        ok: true,
        kind: outcome.kind,
        startedAtMs: outcome.startedAt,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error(
        {
          workspaceId: data.workspaceId,
          artifactId: data.artifactId,
          err: message,
        },
        "dashboard.extractArtifactGraph kickoff failed",
      );
      return { ok: false, error: message };
    }
  });

/**
 * Polled by the dashboard while a re-extraction is in flight. Returns
 * the in-process run lifecycle plus durable per-chunk counts derived
 * from `extraction_status`, so the UI keeps working across server
 * restarts (the run state is forgotten, but the chunk counts persist).
 */
export const getExtractionProgress = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: GetExtractionProgressInput) =>
    ArtifactKeyInputSchema.parse(data),
  )
  .handler(
    async ({ data }): Promise<ExtractionRunState> =>
      getArtifactExtractionProgress(data.workspaceId, data.artifactId),
  );

/**
 * Cancels an in-flight artifact graph extraction. Workers stop pulling
 * new chunks; in-flight LLM calls finish (mid-call abort isn't
 * supported by the inference HTTP layer) and persist their results.
 * Status flips to `"canceled"` once the worker pool drains. Per-chunk
 * extraction_status persistence means a later non-force re-extract
 * picks up exactly where the cancel landed — pause/resume at the
 * artifact granularity, no extra plumbing needed.
 *
 * Returns `not-running` (still ok: true) when there's no active run
 * for the artifact, so the UI's optimistic "is canceling now" state
 * can settle even if the run had already finished naturally.
 */
export const cancelExtraction = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: CancelExtractionInput) =>
    ArtifactKeyInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<CancelExtractionResult> => {
    try {
      const outcome = cancelArtifactExtraction(
        data.workspaceId,
        data.artifactId,
      );
      logger.info(
        {
          workspaceId: data.workspaceId,
          artifactId: data.artifactId,
          outcome: outcome.kind,
        },
        "dashboard.cancelExtraction",
      );
      return outcome.kind === "canceled"
        ? { ok: true, kind: "canceled", startedAtMs: outcome.startedAt }
        : { ok: true, kind: "not-running" };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

/**
 * Returns every currently-running extraction across artifacts. Used by
 * the dashboard's app-wide floating shelf to render in-flight progress
 * at-a-glance, like a dapp's pending-tx tracker. Terminal runs are
 * excluded — when one finishes (succeeded / failed / canceled) it
 * drops off the list and the per-artifact panel picks up the final
 * state via its own poll.
 */
export const listActiveExtractions = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(
    async (): Promise<ActiveExtractionInfo[]> => listActiveExtractionsRunner(),
  );
