import { isErr, isOk, logger } from "@renkonos/core";
import { getDashboardServices } from "~/server/agent/services";
import type {
  ActiveExtractionInfo,
  ExtractionProgressCounts,
  ExtractionRunState,
  ExtractionRunSummary,
} from "./dto";
import { unwrapOrThrow } from "./unwrap";

type RunnerEntry = {
  workspaceId: string;
  artifactId: string;
  startedAt: number;
  finishedAt: number | null;
  status: "running" | "succeeded" | "failed" | "canceled";
  force: boolean;
  summary: ExtractionRunSummary | null;
  errorMessage: string | null;
  promise: Promise<void>;
  controller: AbortController;
  /**
   * Snapshot of the artifact title at start time. Lets the global
   * floating shelf render `Extracting "<title>"` without an extra
   * round-trip per active run. `null` only if the artifact was
   * deleted between extraction kickoff and the title fetch.
   */
  title: string | null;
};

/**
 * In-process tracker for in-flight artifact graph extractions.
 *
 * Detaches the long-running extraction from the request lifecycle so the
 * dashboard's re-extract action isn't bound by fetch / proxy timeouts.
 * The frontend polls `getExtractionProgress` for a single artifact and
 * `listActiveExtractions` for the global floating shelf.
 *
 * Cancel: each run holds an `AbortController`; calling
 * `cancelArtifactExtraction` fires `abort()`, which the
 * `runWithConcurrency` workers in `@renkonos/graph` honor at
 * top-of-loop. In-flight LLM calls finish (no mid-call abort), then
 * workers exit. Status flips to `"canceled"` once the promise settles.
 *
 * Resume: the durable `extraction_status` column is the source of
 * truth for "already done". Calling `startArtifactExtraction` again
 * with `force: false` after a cancel picks up exactly where the cancel
 * landed — no extra book-keeping needed.
 *
 * State is process-local: a server restart loses the run-state map but
 * NOT the underlying chunk progress. After a restart a poll reports
 * `idle` with whatever counts the worker had committed before it died.
 */
const runs = new Map<string, RunnerEntry>();

/**
 * Terminal entries stay readable long enough for the per-artifact poll to
 * observe the final state, then get evicted so the map can't grow without
 * bound across the process lifetime.
 */
const TERMINAL_RUN_TTL_MS = 5 * 60_000;

function pruneTerminalRuns(now = Date.now()): void {
  for (const [k, entry] of runs) {
    if (entry.status === "running" || entry.finishedAt === null) continue;
    if (now - entry.finishedAt > TERMINAL_RUN_TTL_MS) runs.delete(k);
  }
}

const key = (workspaceId: string, artifactId: string): string =>
  `${workspaceId}:${artifactId}`;

const ZERO_PROGRESS_COUNTS: ExtractionProgressCounts = {
  chunksTotal: 0,
  chunksExtracted: 0,
  chunksExtractionFailed: 0,
};

/**
 * Durable per-chunk counts for an artifact, trimmed to the fields the
 * dashboard renders. Falls back to zeros on a repo failure so polls stay
 * non-throwing.
 */
async function fetchProgressCounts(
  workspaceId: string,
  artifactId: string,
): Promise<ExtractionProgressCounts> {
  const services = await getDashboardServices();
  const res = await services.chunkRepo.countProgressByArtifactId(
    artifactId,
    workspaceId,
  );
  return isOk(res)
    ? {
        chunksTotal: res.value.chunksTotal,
        chunksExtracted: res.value.chunksExtracted,
        chunksExtractionFailed: res.value.chunksExtractionFailed,
      }
    : ZERO_PROGRESS_COUNTS;
}

export type StartExtractionOutcome =
  | { kind: "started"; startedAt: number }
  | { kind: "already-running"; startedAt: number };

export async function startArtifactExtraction(
  workspaceId: string,
  artifactId: string,
  force: boolean,
): Promise<StartExtractionOutcome> {
  pruneTerminalRuns();
  const k = key(workspaceId, artifactId);
  const existing = runs.get(k);
  if (existing && existing.status === "running") {
    return { kind: "already-running", startedAt: existing.startedAt };
  }

  const services = await getDashboardServices();

  if (force) {
    // Reset extraction_status so progress counters start at zero. Best
    // effort — if the reset fails, we still try to extract; the prior
    // skip-criteria (`extractionStatus !== "extracted"`) means the run
    // would just no-op, which we'd see as a near-instant succeed.
    const reset = await services.chunkRepo.markExtractionPending(
      artifactId,
      workspaceId,
    );
    if (isErr(reset)) {
      logger.warn(
        {
          workspaceId,
          artifactId,
          err: reset.error.message,
        },
        "extraction-runner.markExtractionPending failed",
      );
    }
  }

  // Snapshot title for the global shelf. Best-effort — a missing
  // artifact will surface as "Extracting…" in the UI rather than
  // failing the whole run.
  const artifact = await unwrapOrThrow(
    services.artifactRepo.findById(artifactId, workspaceId),
  );
  const title = artifact?.title ?? null;

  const startedAt = Date.now();
  const controller = new AbortController();
  logger.info({ workspaceId, artifactId, force }, "extraction-runner.start");

  const promise = executeExtractionRun({
    k,
    services,
    workspaceId,
    artifactId,
    force,
    controller,
    startedAt,
  });

  runs.set(k, {
    workspaceId,
    artifactId,
    startedAt,
    finishedAt: null,
    status: "running",
    force,
    summary: null,
    errorMessage: null,
    promise,
    controller,
    title,
  });

  return { kind: "started", startedAt };
}

type ExecuteExtractionRunParams = {
  k: string;
  services: Awaited<ReturnType<typeof getDashboardServices>>;
  workspaceId: string;
  artifactId: string;
  force: boolean;
  controller: AbortController;
  startedAt: number;
};

async function executeExtractionRun({
  k,
  services,
  workspaceId,
  artifactId,
  force,
  controller,
  startedAt,
}: ExecuteExtractionRunParams): Promise<void> {
  try {
    const result = await services.extractionService.extractFromArtifact(
      artifactId,
      workspaceId,
      { force, signal: controller.signal },
    );
    const entry = runs.get(k);
    if (!entry) return;
    if (isOk(result)) {
      // Distinguish a clean cancel from a clean success. The runner
      // signal aborts when the user clicks Cancel; when it fires
      // mid-run, the worker pool drains in-flight calls then returns
      // a partial summary — semantically "canceled", not "succeeded".
      const wasCanceled = controller.signal.aborted;
      entry.status = wasCanceled ? "canceled" : "succeeded";
      entry.summary = {
        artifactId: result.value.artifactId,
        chunksTotal: result.value.chunksTotal,
        chunksExtracted: result.value.chunksExtracted,
        chunksSkipped: result.value.chunksSkipped,
        durationMs: Date.now() - startedAt,
      };
      logger.info(
        { workspaceId, canceled: wasCanceled, ...entry.summary },
        wasCanceled ? "extraction-runner.canceled" : "extraction-runner.done",
      );
    } else {
      entry.status = "failed";
      entry.errorMessage = result.error.message;
      logger.error(
        {
          workspaceId,
          artifactId,
          err: result.error.message,
          durationMs: Date.now() - startedAt,
        },
        "extraction-runner.failed",
      );
    }
    entry.finishedAt = Date.now();
  } catch (err) {
    const entry = runs.get(k);
    if (!entry) return;
    entry.status = "failed";
    entry.errorMessage = err instanceof Error ? err.message : String(err);
    entry.finishedAt = Date.now();
    logger.error(
      { workspaceId, artifactId, err: entry.errorMessage },
      "extraction-runner.crashed",
    );
  }
}

export type CancelExtractionOutcome =
  | { kind: "canceled"; startedAt: number }
  | { kind: "not-running" };

export function cancelArtifactExtraction(
  workspaceId: string,
  artifactId: string,
): CancelExtractionOutcome {
  const entry = runs.get(key(workspaceId, artifactId));
  if (entry?.status !== "running") {
    return { kind: "not-running" };
  }
  // Fire the AbortController; the worker pool inside `runWithConcurrency`
  // will exit at next top-of-loop. Status flips to "canceled" inside
  // the promise's completion handler once in-flight calls resolve.
  entry.controller.abort();
  logger.info(
    { workspaceId, artifactId, startedAt: entry.startedAt },
    "extraction-runner.cancel",
  );
  return { kind: "canceled", startedAt: entry.startedAt };
}

export async function getArtifactExtractionProgress(
  workspaceId: string,
  artifactId: string,
): Promise<ExtractionRunState> {
  pruneTerminalRuns();
  const services = await getDashboardServices();
  const [progress, stats] = await Promise.all([
    fetchProgressCounts(workspaceId, artifactId),
    unwrapOrThrow(services.artifactRepo.stats(workspaceId, artifactId)),
  ]);

  const entry = runs.get(key(workspaceId, artifactId));
  return !entry
    ? { status: "idle", progress, stats }
    : {
        status: entry.status,
        startedAtMs: entry.startedAt,
        finishedAtMs: entry.finishedAt,
        force: entry.force,
        summary: entry.summary,
        errorMessage: entry.errorMessage,
        title: entry.title,
        canceling:
          entry.status === "running" && entry.controller.signal.aborted,
        progress,
        stats,
      };
}

/**
 * Snapshot of every currently-running extraction run, used by the
 * dashboard's app-wide floating shelf to render in-flight progress
 * across artifacts. Each entry mirrors the shape rendered in the
 * per-artifact panel but with just enough info to identify which
 * artifact (id + title) the run belongs to.
 *
 * Terminal runs (succeeded / failed / canceled) are NOT included —
 * the shelf is for in-flight state only. The per-artifact polling
 * picks up final-status info when a user navigates back.
 */
export async function listActiveExtractions(): Promise<ActiveExtractionInfo[]> {
  pruneTerminalRuns();
  const running = [...runs.values()].filter(
    (entry) => entry.status === "running",
  );

  return Promise.all(
    running.map(
      async (entry): Promise<ActiveExtractionInfo> => ({
        workspaceId: entry.workspaceId,
        artifactId: entry.artifactId,
        title: entry.title,
        startedAtMs: entry.startedAt,
        force: entry.force,
        canceling: entry.controller.signal.aborted,
        progress: await fetchProgressCounts(
          entry.workspaceId,
          entry.artifactId,
        ),
      }),
    ),
  );
}
