import { match as matchKind } from "@onrails/pattern";
import { match, type ResultAsync } from "@onrails/result";
import { extractContentIsolated } from "@renkonos/content-extract";
import {
  artifactTypeForPath,
  type GitIngestionJobInput,
  type IngestionJob,
  type IngestionJobInput,
  type IngestionWarning,
  isErr,
  logger,
  type UploadIngestionJobInput,
  withSourceTrust,
  type ZipIngestionJobInput,
} from "@renkonos/core";
import { detectOriginalKind } from "@renkonos/core/uploads";
import {
  type EnqueueManyOutcome,
  IngestionJobEventRepository,
  type IngestionJobRepository,
} from "@renkonos/storage";
import { categorizeFetchError } from "@renkonos/web";
import { type ClonedFile, cloneAndCollect } from "./git-repo-clone";
import { createInferenceTelemetry } from "./inference-telemetry";
import type { IngestionRunContext } from "./ingest-run-context";
import type {
  IngestCommonOptions,
  IngestionService,
  IngestResult,
} from "./ingestion-service";
import { maybeOccurredAt } from "./occurred-at";
import { deleteStagedUpload, sweepOrphanUploads } from "./upload-staging";
import { extractZip, type ZippedEntry } from "./zip-extract";

/** Staged upload bytes older than this with no successful job are swept. */
const UPLOAD_ORPHAN_TTL_MS = 6 * 60 * 60 * 1000;

function titleFromFilename(filename: string): string {
  const base = filename.replace(/^.*[/\\]/, "").replace(/\.[^.]+$/, "");
  return base.trim() || filename;
}

export type IngestionJobWorkerCtorOptions = IngestionJobWorkerOptions & {
  eventRepo?: IngestionJobEventRepository;
  embeddingProvider?: string;
  extractionProvider?: string;
  /** Test-only injection point; avoids module-mocking `./git-repo-clone`. */
  cloneAndCollect?: typeof cloneAndCollect;
  /** Test-only injection point; avoids module-mocking `./zip-extract`. */
  extractZip?: typeof extractZip;
};

export type IngestionJobWorkerOptions = {
  /** How often to check for new queued work when idle. Default 1.5s. */
  pollIntervalMs?: number;
  /** Stable identifier written to `claimed_by` on every claim. */
  workerId?: string;
  /**
   * How often the worker bumps `last_heartbeat_at` while a job is
   * running. Default 30s. Should be << leaseWindowMs.
   */
  heartbeatIntervalMs?: number;
  /**
   * After this many ms with no heartbeat, the reaper treats a `running`
   * row as crashed and either reschedules it (attempts < max) or marks
   * it failed (attempts >= max). Default 2 minutes — comfortably more
   * than 4× the default heartbeat interval.
   */
  leaseWindowMs?: number;
  /**
   * Hard cap on a single job's processing time. Past this, the worker
   * aborts the in-flight ingestion and marks the job failed (or
   * reschedules per retry budget). Default 30 minutes — generous for
   * graph-extraction-heavy ingests but bounded.
   */
  jobTimeoutMs?: number;
  /**
   * How often to run `sweepStaleLeases` from this worker. The sweep is
   * idempotent and cheap (partial index keyed on
   * `status='running' AND last_heartbeat_at < cutoff`), so multiple
   * workers running it in parallel is fine. Default 30s.
   */
  sweepIntervalMs?: number;
};

type JobFailureClassification = {
  code: string;
  message: string;
  retryable: boolean;
};

const backoffDelayMs = (attempts: number): number =>
  Math.min(30_000, 1_000 * 2 ** Math.max(0, attempts - 1));

type FinalizeOutcome = "updated" | "skipped" | "errored";

type FinalizeJobCtx = { workerId: string; jobId: string };

type FinalizeJobMessages = {
  errorLog: string;
  skippedLog: string;
  onUpdated: () => Promise<void> | void;
};

/**
 * Shared skeleton for the three job-repo mutations that finalize a job's
 * outcome (mark succeeded / reschedule / mark failed): mutate → log +
 * bail on repo error → log + bail if the row is no longer `running`
 * (lease already lost) → run the outcome-specific side effect. Callers
 * supply only what differs between them via `msgs`.
 */
const finalizeJobOutcome = async (
  mutation: ResultAsync<boolean, Error>,
  ctx: FinalizeJobCtx,
  msgs: FinalizeJobMessages,
): Promise<FinalizeOutcome> =>
  mutation.match(
    async (updated) => {
      if (!updated) {
        logger.info(ctx, msgs.skippedLog);
        return "skipped";
      }
      await msgs.onUpdated();
      return "updated";
    },
    (err) => {
      logger.error({ ...ctx, err: err.message }, msgs.errorLog);
      return "errored";
    },
  );

/**
 * Reconstitutes the enqueue-time {@link IngestPlan} fields off the job row
 * into the {@link IngestCommonOptions} every ingest kind shares, plus the
 * per-run plumbing (signal, artifact hook, telemetry context). Per-kind
 * dispatch in #runJobIngestion supplies only the source fields.
 */
function baseIngestOptions(
  job: IngestionJob,
  signal: AbortSignal,
  onArtifactCreated: (artifactId: string) => Promise<void>,
  runContext: IngestionRunContext,
): IngestCommonOptions {
  const input = job.input;
  return {
    workspaceId: job.workspaceId,
    embeddingModel: input.embeddingModel,
    completionModel: input.extractionModel ?? input.completionModel,
    extractionProvider: input.extractionProvider,
    extractGraph: input.extractGraph,
    chunkSize: input.chunkSize,
    chunkOverlap: input.chunkOverlap,
    signal,
    onArtifactCreated,
    runContext,
  };
}

/** Job kinds that produce an artifact (git/zip expand into child jobs instead). */
type ArtifactJobInput = Exclude<
  IngestionJobInput,
  GitIngestionJobInput | ZipIngestionJobInput
>;

type EnqueueError = { error: Error };

const isEnqueueError = (o: EnqueueManyOutcome): o is EnqueueError =>
  "error" in o;

type ExpanderKind = "git" | "zip";

const expanderEnqueueFailedWarning = (
  kind: ExpanderKind,
  failures: EnqueueError[],
  totalFiles: number,
): IngestionWarning => ({
  code:
    kind === "git"
      ? "git_expander_enqueue_failed"
      : "zip_expander_enqueue_failed",
  message: `${failures.length}/${totalFiles} file(s) failed to enqueue; first error: ${failures[0]?.error.message ?? "unknown"}`,
  failedCount: failures.length,
  totalFiles,
});

const gitExpanderTruncatedWarning = (
  matched: number,
  collected: number,
): IngestionWarning => ({
  code: "git_expander_truncated",
  message: `repo has ${matched} matching file(s); only ${collected} were ingested (maxFiles cap)`,
  matched,
  collected,
});

/** Model knobs an expander's child jobs inherit from the parent job. */
const inheritedModelFields = ({
  embeddingModel,
  completionModel,
  extractionModel,
  extractionProvider,
  extractGraph,
}: IngestionJobInput) => ({
  embeddingModel,
  completionModel,
  extractionModel,
  extractionProvider,
  extractGraph,
});

/** Build the `text` child-job input for one cloned repo file. */
const gitChildTextInput = (
  input: GitIngestionJobInput,
  repoSlug: string,
  ref: string,
  file: ClonedFile,
  committedAt: Date | null,
): IngestionJobInput => ({
  kind: "text",
  title: `${repoSlug.split("/").at(-1)}/${file.path}`,
  type: artifactTypeForPath(file.path),
  content: file.content,
  metadata: { source: "git", repo: repoSlug, ref, path: file.path },
  ...maybeOccurredAt(committedAt, "git_author"),
  ...inheritedModelFields(input),
});

const entryNoun = (n: number): string => (n === 1 ? "entry" : "entries");

const zipExpanderTruncatedWarning = (
  matched: number,
  collected: number,
): IngestionWarning => ({
  code: "zip_expander_truncated",
  message: `archive has ${matched} matching ${entryNoun(matched)}; only ${collected} were ingested (maxFiles cap)`,
  matched,
  collected,
});

const zipExpanderRejectedEntriesWarning = (
  rejected: number,
): IngestionWarning => ({
  code: "zip_expander_rejected_entries",
  message: `${rejected} ${entryNoun(rejected)} rejected (unsafe path or over the decompressed-size cap)`,
  rejected,
});

/** Build the `upload` child-job input for one extracted zip entry. */
const zipChildUploadInput = (
  input: ZipIngestionJobInput,
  archiveName: string,
  entry: ZippedEntry,
): IngestionJobInput => ({
  kind: "upload",
  uploadPath: entry.stagedPath,
  filename: entry.path,
  mimeType: "",
  byteSize: entry.byteSize,
  title: `${archiveName}/${entry.path}`,
  metadata: { source: "zip", archive: archiveName, path: entry.path },
  ...inheritedModelFields(input),
});

export class IngestionJobWorker {
  readonly #jobRepo: IngestionJobRepository;
  readonly #eventRepo: IngestionJobEventRepository;
  readonly #ingestionService: IngestionService;
  readonly #embeddingProvider: string;
  readonly #extractionProvider: string;
  readonly #pollIntervalMs: number;
  readonly #workerId: string;
  readonly #heartbeatIntervalMs: number;
  readonly #leaseWindowMs: number;
  readonly #jobTimeoutMs: number;
  readonly #sweepIntervalMs: number;
  readonly #cloneAndCollect: typeof cloneAndCollect;
  readonly #extractZip: typeof extractZip;
  #lastSweepAt = 0;

  constructor(
    jobRepo: IngestionJobRepository,
    ingestionService: IngestionService,
    options: IngestionJobWorkerCtorOptions = {},
  ) {
    this.#jobRepo = jobRepo;
    this.#eventRepo = options.eventRepo ?? new IngestionJobEventRepository();
    this.#ingestionService = ingestionService;
    this.#embeddingProvider = options.embeddingProvider ?? "ollama";
    this.#extractionProvider = options.extractionProvider ?? "ollama";
    this.#pollIntervalMs = options.pollIntervalMs ?? 1_500;
    this.#workerId = options.workerId ?? `worker-${crypto.randomUUID()}`;
    this.#heartbeatIntervalMs = options.heartbeatIntervalMs ?? 30_000;
    this.#leaseWindowMs = options.leaseWindowMs ?? 2 * 60_000;
    this.#jobTimeoutMs = options.jobTimeoutMs ?? 30 * 60_000;
    this.#sweepIntervalMs = options.sweepIntervalMs ?? 30_000;
    this.#cloneAndCollect = options.cloneAndCollect ?? cloneAndCollect;
    this.#extractZip = options.extractZip ?? extractZip;
  }

  getId(): string {
    return this.#workerId;
  }

  async run(signal?: AbortSignal): Promise<void> {
    logger.info(
      {
        workerId: this.#workerId,
        pollIntervalMs: this.#pollIntervalMs,
        leaseWindowMs: this.#leaseWindowMs,
        jobTimeoutMs: this.#jobTimeoutMs,
      },
      "ingestion.worker start",
    );

    while (!signal?.aborted) {
      await this.#maybeSweep();

      const claimed = await this.#jobRepo.claimNext(this.#workerId);
      if (isErr(claimed)) {
        logger.error(
          { workerId: this.#workerId, err: claimed.error.message },
          "ingestion.worker claim failed",
        );
        await Bun.sleep(this.#pollIntervalMs);
        continue;
      }

      const job = claimed.value;
      if (!job) {
        await Bun.sleep(this.#pollIntervalMs);
        continue;
      }

      await this.#processJob(job, signal);
    }

    logger.info({ workerId: this.#workerId }, "ingestion.worker stop");
  }

  /**
   * Reaper sweep — reclaims abandoned `running` jobs (worker crashed,
   * or job exceeded its lease without heartbeating). Cheap because of
   * the partial index on `status='running'`. Throttled per worker to
   * avoid every claim cycle hitting it; with multiple workers, the
   * collective sweep frequency is roughly N / sweepIntervalMs.
   */
  async #maybeSweep(): Promise<void> {
    const now = Date.now();
    if (now - this.#lastSweepAt < this.#sweepIntervalMs) return;
    this.#lastSweepAt = now;
    const orphans = await sweepOrphanUploads(UPLOAD_ORPHAN_TTL_MS);
    if (orphans > 0) {
      logger.info(
        { workerId: this.#workerId, orphans },
        "ingestion.worker swept orphan upload files",
      );
    }
    const result = await this.#jobRepo.sweepStaleLeases({
      leaseWindowMs: this.#leaseWindowMs,
    });
    match(
      result,
      ({ requeued, failed }) => {
        if (requeued > 0 || failed > 0) {
          logger.warn(
            { workerId: this.#workerId, requeued, failed },
            "ingestion.worker reaped stale leases",
          );
        }
      },
      (err) => {
        logger.error(
          { workerId: this.#workerId, err: err.message },
          "ingestion.worker sweep failed",
        );
      },
    );
  }

  /** Periodic `last_heartbeat_at` bump for a running job. */
  #startHeartbeat(
    jobId: string,
    getHeartbeat: () => IngestionRunContext["heartbeat"],
  ): { dispose: () => void } {
    const handle = setInterval(() => {
      void this.#jobRepo.heartbeat(jobId, getHeartbeat()).match(
        () => undefined,
        (err) => {
          logger.warn(
            { workerId: this.#workerId, jobId, err: err.message },
            "ingestion.worker heartbeat failed",
          );
        },
      );
    }, this.#heartbeatIntervalMs);
    return { dispose: () => clearInterval(handle) };
  }

  /** `onArtifactCreated` hook wiring the pipeline to `attachArtifact`. */
  #makeArtifactAttachHandler(
    jobId: string,
  ): (artifactId: string) => Promise<void> {
    return async (artifactId: string) => {
      const attached = await this.#jobRepo.attachArtifact(jobId, artifactId);
      if (isErr(attached)) {
        logger.warn(
          {
            workerId: this.#workerId,
            jobId,
            artifactId,
            err: attached.error.message,
          },
          "ingestion.worker attachArtifact failed",
        );
      }
    };
  }

  #createJobRuntime(
    job: IngestionJob,
    parentSignal: AbortSignal | undefined,
  ): {
    /** Fires on worker shutdown (parent) or when the per-job timeout elapses. */
    signal: AbortSignal;
    onArtifactCreated: (artifactId: string) => Promise<void>;
    runContext: IngestionRunContext;
    cleanup: () => void;
  } {
    const timeout = AbortSignal.timeout(this.#jobTimeoutMs);
    const signal = parentSignal
      ? AbortSignal.any([parentSignal, timeout])
      : timeout;
    const runContext: IngestionRunContext = {
      jobId: job.id,
      telemetry: createInferenceTelemetry({ eventRepo: this.#eventRepo }),
      heartbeat: { currentPhase: "fetching" },
      embeddingProvider: this.#embeddingProvider,
      extractionProvider:
        job.input.extractionProvider ?? this.#extractionProvider,
    };
    const { dispose: disposeHeartbeat } = this.#startHeartbeat(
      job.id,
      () => runContext.heartbeat,
    );
    const onArtifactCreated = this.#makeArtifactAttachHandler(job.id);
    return {
      signal,
      onArtifactCreated,
      runContext,
      cleanup: disposeHeartbeat,
    };
  }

  #runJobIngestion(
    job: IngestionJob,
    jobInput: ArtifactJobInput,
    signal: AbortSignal,
    onArtifactCreated: (artifactId: string) => Promise<void>,
    runContext: IngestionRunContext,
  ): ResultAsync<IngestResult, Error> {
    const base = baseIngestOptions(job, signal, onArtifactCreated, runContext);
    return matchKind(jobInput)
      .with({ kind: "web" }, (input) =>
        this.#ingestionService.ingestWeb({
          ...base,
          url: input.url,
          title: input.title,
          metadata: input.metadata,
        }),
      )
      .with({ kind: "upload" }, (input) =>
        this.#runUploadIngestion(input, base),
      )
      .with({ kind: "text" }, (input) =>
        this.#ingestionService.ingest({
          ...base,
          title: input.title,
          type: input.type,
          content: input.content,
          metadata: input.metadata,
          ...maybeOccurredAt(
            input.occurredAt ?? null,
            input.occurredAtSource ?? "explicit",
          ),
        }),
      )
      .with({ kind: "update" }, (input) =>
        this.#ingestionService.updateArtifactContent({
          ...base,
          artifactId: input.artifactId,
          content: input.content,
          title: input.title,
          type: input.type,
          metadata: input.metadata,
        }),
      )
      .exhaustive();
  }

  /**
   * Upload jobs: read the staged bytes, run the content-extractor registry,
   * then feed the extracted text into the same pipeline as text/web. The
   * staged file is removed on success (via `#finalizeJobSuccess`); failures
   * leave it for retry / orphan sweep.
   */
  #runUploadIngestion(
    input: UploadIngestionJobInput,
    base: IngestCommonOptions,
  ): ResultAsync<IngestResult, Error> {
    return extractContentIsolated({
      uploadPath: input.uploadPath,
      mimeType: input.mimeType,
      filename: input.filename,
    }).andThen((extracted) => {
      // PDF/Markdown uploads keep their original bytes (#196): the service
      // copies the staged file to durable originals storage; the staged
      // file itself is still deleted by #finalizeJobSuccess as before.
      const originalKind = detectOriginalKind(input.mimeType, input.filename);
      return this.#ingestionService.ingest({
        ...base,
        title: input.title?.trim() || titleFromFilename(input.filename),
        type: extracted.format,
        content: extracted.content,
        original: originalKind
          ? { stagedPath: input.uploadPath, mimeType: originalKind.mimeType }
          : undefined,
        metadata: withSourceTrust(
          {
            source: "manual_upload",
            filename: input.filename,
            mimeType: input.mimeType,
            byteSize: input.byteSize,
            ...input.metadata,
          },
          "upload",
        ),
        ...maybeOccurredAt(input.lastModifiedAt ?? null, "file_mtime"),
      });
    });
  }

  async #finalizeJobSuccess(
    job: IngestionJob,
    artifactId: string,
    resumed: boolean,
    warnings: IngestResult["warnings"],
  ): Promise<void> {
    await finalizeJobOutcome(
      this.#jobRepo.markSucceeded(job.id, artifactId, resumed, warnings),
      { workerId: this.#workerId, jobId: job.id },
      {
        errorLog: "ingestion.worker failed to mark succeeded",
        skippedLog:
          "ingestion.worker skipped success finalize because job is no longer running",
        onUpdated: async () => {
          if (job.input.kind === "upload") {
            await deleteStagedUpload(job.input.uploadPath);
          }
          logger.info(
            {
              workerId: this.#workerId,
              jobId: job.id,
              artifactId,
              warningCodes: warnings.map((warning) => warning.code),
            },
            "ingestion.worker job succeeded",
          );
        },
      },
    );
  }

  async #rescheduleFailedJob(
    job: IngestionJob,
    failure: JobFailureClassification,
  ): Promise<void> {
    const runAfter = new Date(Date.now() + backoffDelayMs(job.attempts));
    await finalizeJobOutcome(
      this.#jobRepo.reschedule(job.id, runAfter, failure.code, failure.message),
      { workerId: this.#workerId, jobId: job.id },
      {
        errorLog: "ingestion.worker failed to reschedule job",
        skippedLog:
          "ingestion.worker skipped reschedule because job is no longer running",
        onUpdated: () => {
          logger.warn(
            {
              workerId: this.#workerId,
              jobId: job.id,
              runAfter,
              code: failure.code,
            },
            "ingestion.worker rescheduled job",
          );
        },
      },
    );
  }

  async #finalizeFailedJob(
    job: IngestionJob,
    failure: JobFailureClassification,
  ): Promise<void> {
    await finalizeJobOutcome(
      this.#jobRepo.markFailed(job.id, failure.code, failure.message),
      { workerId: this.#workerId, jobId: job.id },
      {
        errorLog: "ingestion.worker failed to mark failed",
        skippedLog:
          "ingestion.worker skipped failure finalize because job is no longer running",
        onUpdated: () => {
          logger.error(
            {
              workerId: this.#workerId,
              jobId: job.id,
              code: failure.code,
              err: failure.message,
            },
            "ingestion.worker job failed",
          );
        },
      },
    );
  }

  /**
   * Batch-enqueues one child job per collected item (a cloned git file or
   * an extracted zip entry). Per-item failures don't fail the expander —
   * they're logged and folded into a single `{kind}_expander_enqueue_failed`
   * warning on the parent job.
   */
  async #enqueueChildren<TItem>(
    job: IngestionJob,
    kind: ExpanderKind,
    items: TItem[],
    toInput: (item: TItem) => IngestionJobInput,
  ): Promise<IngestionWarning[]> {
    const warnings: IngestionWarning[] = [];
    await this.#jobRepo
      .enqueueMany(
        items.map((item) => ({
          workspaceId: job.workspaceId,
          input: toInput(item),
          parentJobId: job.id,
        })),
      )
      .match(
        (outcomes) => {
          const failures = outcomes.filter(isEnqueueError);
          for (const failure of failures) {
            logger.warn(
              {
                workerId: this.#workerId,
                jobId: job.id,
                err: failure.error.message,
              },
              `ingestion.worker ${kind} expander failed to enqueue child`,
            );
          }
          if (failures.length > 0) {
            warnings.push(
              expanderEnqueueFailedWarning(kind, failures, items.length),
            );
          }
        },
        (err) => {
          // Batch-level failure (e.g. dedup lookup couldn't run) — every
          // item in this call failed to enqueue.
          logger.warn(
            { workerId: this.#workerId, jobId: job.id, err: err.message },
            `ingestion.worker ${kind} expander batch enqueue failed`,
          );
          warnings.push(
            expanderEnqueueFailedWarning(kind, [{ error: err }], items.length),
          );
        },
      );
    return warnings;
  }

  /** Marks an expander job's children as queued and logs the outcome. */
  async #finishExpanderJob(
    job: IngestionJob,
    kind: ExpanderKind,
    enqueuedCount: number,
    warnings: IngestionWarning[],
    logFields: Record<string, unknown>,
  ): Promise<void> {
    await this.#jobRepo.markExpanded(job.id, enqueuedCount, warnings).match(
      () => undefined,
      (err) =>
        logger.error(
          { workerId: this.#workerId, jobId: job.id, err: err.message },
          `ingestion.worker failed to mark ${kind} job expanded`,
        ),
    );
    logger.info(
      {
        workerId: this.#workerId,
        jobId: job.id,
        enqueued: enqueuedCount,
        warnings: warnings.length,
        ...logFields,
      },
      kind === "git"
        ? "ingestion.worker git repo expanded"
        : "ingestion.worker zip archive expanded",
    );
  }

  /**
   * Expander path for `git` jobs: clone the repo once, then enqueue a
   * `text` child job per collected file (inheriting the git job's model
   * knobs) so each file flows through the normal pipeline. The git job
   * itself produces no artifact — it's marked succeeded once its children
   * are queued. Clone/enqueue failures route through the standard
   * retry/fail handling.
   */
  async #processGitExpander(
    job: IngestionJob,
    input: GitIngestionJobInput,
    parentSignal: AbortSignal | undefined,
  ): Promise<void> {
    const cloned = await this.#cloneAndCollect(input.repoUrl, {
      ref: input.ref,
      maxFiles: input.maxFiles,
      excludeGlobs: input.excludeGlobs,
    });
    if (isErr(cloned)) {
      await this.#handleJobFailure(job, cloned.error, parentSignal);
      return;
    }

    const { owner, repo, ref, files, matched, truncated, committedAt } =
      cloned.value;
    const repoSlug = `${owner}/${repo}`;
    const warnings = await this.#enqueueChildren(job, "git", files, (file) =>
      gitChildTextInput(input, repoSlug, ref, file, committedAt),
    );
    if (truncated) {
      warnings.push(gitExpanderTruncatedWarning(matched, files.length));
    }

    await this.#finishExpanderJob(job, "git", files.length, warnings, {
      repo: repoSlug,
      ref,
      matched,
    });
  }

  /**
   * Expander path for `zip` jobs: extract the staged archive once (staging
   * each valid entry as raw bytes), then enqueue an `upload` child job per
   * entry so it flows through the same binary-capable pipeline as a normal
   * file upload. The zip job itself produces no artifact — it's marked
   * succeeded once its children are queued, mirroring `#processGitExpander`.
   * The staged archive is always removed, success or failure.
   */
  async #processZipExpander(
    job: IngestionJob,
    input: ZipIngestionJobInput,
    parentSignal: AbortSignal | undefined,
  ): Promise<void> {
    const extracted = await this.#extractZip(input.uploadPath, {
      maxFiles: input.maxFiles,
      excludeGlobs: input.excludeGlobs,
    });
    await deleteStagedUpload(input.uploadPath);
    if (isErr(extracted)) {
      await this.#handleJobFailure(job, extracted.error, parentSignal);
      return;
    }

    const { files, matched, truncated, rejected } = extracted.value;
    const archiveName = titleFromFilename(input.filename);
    const warnings = await this.#enqueueChildren(job, "zip", files, (entry) =>
      zipChildUploadInput(input, archiveName, entry),
    );
    if (truncated) {
      warnings.push(zipExpanderTruncatedWarning(matched, files.length));
    }
    if (rejected > 0) {
      warnings.push(zipExpanderRejectedEntriesWarning(rejected));
    }

    await this.#finishExpanderJob(job, "zip", files.length, warnings, {
      archive: archiveName,
      matched,
      rejected,
    });
  }

  /**
   * `jobSignal` (shutdown or per-job timeout) drives classification;
   * `parentSignal` (shutdown only) vetoes the retry. Expanders run without a
   * job runtime, so for them the two are the same signal.
   */
  async #handleJobFailure(
    job: IngestionJob,
    error: Error,
    parentSignal: AbortSignal | undefined,
    jobSignal: AbortSignal | undefined = parentSignal,
  ): Promise<void> {
    const failure = this.#classifyFailure(job, error, jobSignal);
    const shouldRetry =
      failure.retryable &&
      job.attempts < job.maxAttempts &&
      !parentSignal?.aborted;
    if (shouldRetry) {
      await this.#rescheduleFailedJob(job, failure);
      return;
    }
    await this.#finalizeFailedJob(job, failure);
  }

  async #processJob(
    job: IngestionJob,
    parentSignal: AbortSignal | undefined,
  ): Promise<void> {
    logger.info(
      {
        workerId: this.#workerId,
        jobId: job.id,
        workspaceId: job.workspaceId,
        kind: job.kind,
        attempts: job.attempts,
        maxAttempts: job.maxAttempts,
      },
      "ingestion.worker processing job",
    );

    const { input } = job;
    if (input.kind === "git") {
      return this.#processGitExpander(job, input, parentSignal);
    }
    if (input.kind === "zip") {
      return this.#processZipExpander(job, input, parentSignal);
    }
    return this.#runIngestionJob(job, input, parentSignal);
  }

  /** Artifact-producing jobs: run the pipeline under a lifecycle-managed runtime. */
  async #runIngestionJob(
    job: IngestionJob,
    input: ArtifactJobInput,
    parentSignal: AbortSignal | undefined,
  ): Promise<void> {
    const runtime = this.#createJobRuntime(job, parentSignal);

    try {
      await this.#runJobIngestion(
        job,
        input,
        runtime.signal,
        runtime.onArtifactCreated,
        runtime.runContext,
      ).match(
        (value) =>
          this.#finalizeJobSuccess(
            job,
            value.artifact.id,
            value.resumed,
            value.warnings,
          ),
        (error) =>
          this.#handleJobFailure(job, error, parentSignal, runtime.signal),
      );
    } finally {
      runtime.cleanup();
    }
  }

  /**
   * Maps a thrown ingestion error into the structured failure shape the
   * job repo persists. Web fetch errors retain their categorization
   * (forbidden / not_html / oversize / parse_failed / fetch_failed +
   * retryable hint); anything that escapes that becomes `ingest_failed`,
   * marked retryable. If the per-job timeout fired, classify as
   * `timeout` (retryable so a flaky model gets another shot, but the
   * higher attempt count still bounds the loop).
   */
  #classifyFailure(
    job: IngestionJob,
    error: Error,
    signal: AbortSignal | undefined,
  ): JobFailureClassification {
    if (signal?.aborted) {
      return {
        code: "timeout",
        message: `job exceeded timeout of ${this.#jobTimeoutMs}ms: ${error.message}`,
        retryable: true,
      };
    }
    if (job.input.kind === "web") {
      const categorized = categorizeFetchError(error);
      return {
        code:
          categorized.code === "unknown" ? "ingest_failed" : categorized.code,
        message: categorized.message,
        retryable:
          categorized.code === "unknown" ? true : categorized.retryable,
      };
    }
    return {
      code: "ingest_failed",
      message: error.message,
      retryable: true,
    };
  }
}
