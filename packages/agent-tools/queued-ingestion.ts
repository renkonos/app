import { type Maybe, match, none, some } from "@onrails/maybe";
import { match as matchPattern } from "@onrails/pattern";
import {
  errAsync,
  fromSafePromise,
  okAsync,
  type ResultAsync,
} from "@onrails/result";
import {
  type Artifact,
  type IngestionJobInput,
  logSwallow,
} from "@renkonos/core";
import type { AgentToolServices, ToolCtx } from "./types";

function resolveDefaultPollIntervalMs(): number {
  const raw = process.env.RENKONOS_TEST_POLL_MS;
  if (!raw) return 1_000;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? Math.max(50, parsed) : 1_000;
}

const DEFAULT_POLL_INTERVAL_MS = resolveDefaultPollIntervalMs();
const DEFAULT_WAIT_TIMEOUT_MS = 5 * 60_000;

type PollConfig = {
  timeoutMs: number;
  pollIntervalMs: number;
};
type CancelFailure = {
  reason: string;
  message: string;
};

const resolveTerminalArtifact = (
  services: AgentToolServices,
  ctx: ToolCtx,
  jobId: string,
): ResultAsync<Maybe<Artifact>, Error> =>
  services.ingestionJobRepo.findById(jobId, ctx.workspaceId).andThen((job) => {
    if (!job) {
      return errAsync<Maybe<Artifact>, Error>(
        new Error(`Queued ingestion job ${jobId} disappeared.`),
      );
    }
    return matchPattern(job.status)
      .with("failed", () =>
        errAsync<Maybe<Artifact>, Error>(
          new Error(
            job.errorMessage ??
              `Queued ingestion job failed${job.errorCode ? ` (${job.errorCode})` : ""}.`,
          ),
        ),
      )
      .with("canceled", () =>
        errAsync<Maybe<Artifact>, Error>(
          new Error(job.errorMessage ?? "Queued ingestion job was canceled."),
        ),
      )
      .with("succeeded", () => {
        if (!job.artifactId) {
          return errAsync<Maybe<Artifact>, Error>(
            new Error(
              `Queued ingestion job ${jobId} succeeded without an artifact id.`,
            ),
          );
        }
        return services.artifactRepo
          .findById(job.artifactId, ctx.workspaceId)
          .andThen((artifact) =>
            artifact
              ? okAsync<Maybe<Artifact>, Error>(some(artifact))
              : errAsync<Maybe<Artifact>, Error>(
                  new Error(
                    `Artifact ${job.artifactId} from queued ingestion job ${jobId} was not found.`,
                  ),
                ),
          );
      })
      .with("queued", () => okAsync<Maybe<Artifact>, Error>(none<Artifact>()))
      .with("running", () => okAsync<Maybe<Artifact>, Error>(none<Artifact>()))
      .exhaustive();
  });

const cancelJobBestEffort = (
  services: AgentToolServices,
  ctx: ToolCtx,
  jobId: string,
  reason: string,
): Promise<void> =>
  services.ingestionJobRepo.cancel(jobId, ctx.workspaceId, reason).then(
    logSwallow("agent-tools queued ingest cancel failed", {
      traceId: ctx.traceId,
      workspaceId: ctx.workspaceId,
      jobId,
    }),
  );

const cancelThenFail = (
  services: AgentToolServices,
  ctx: ToolCtx,
  jobId: string,
  failure: CancelFailure,
): ResultAsync<Artifact, Error> =>
  fromSafePromise(
    cancelJobBestEffort(services, ctx, jobId, failure.reason),
  ).andThen(() => errAsync<Artifact, Error>(new Error(failure.message)));

function pollForTerminalArtifact(
  services: AgentToolServices,
  ctx: ToolCtx,
  jobId: string,
  config: PollConfig,
  startedAt: number,
): ResultAsync<Artifact, Error> {
  if (Date.now() - startedAt >= config.timeoutMs) {
    return cancelThenFail(services, ctx, jobId, {
      reason: "Timed out waiting for queued ingestion to finish",
      message: `Queued ingestion timed out after ${Math.round(config.timeoutMs / 1000)}s. Ensure the ingestion worker is running.`,
    });
  }
  if (ctx.signal?.aborted) {
    return cancelThenFail(services, ctx, jobId, {
      reason: "Tool call aborted while waiting for queued ingestion",
      message: "Ingestion was canceled because the tool call aborted.",
    });
  }
  return resolveTerminalArtifact(services, ctx, jobId).andThen((maybe) =>
    match(
      maybe,
      (artifact) => okAsync<Artifact, Error>(artifact),
      () => {
        // Elapsed seconds against the deadline: monotonic, and the only
        // honest progress measure while the worker owns the job.
        ctx.onProgress?.({
          progress: Math.round((Date.now() - startedAt) / 1000),
          total: Math.round(config.timeoutMs / 1000),
          message: "Waiting for the ingestion worker to finish the job",
        });
        return fromSafePromise(Bun.sleep(config.pollIntervalMs)).andThen(() =>
          pollForTerminalArtifact(services, ctx, jobId, config, startedAt),
        );
      },
    ),
  );
}

const waitForTerminalJob = (
  services: AgentToolServices,
  ctx: ToolCtx,
  jobId: string,
  timeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
): ResultAsync<Artifact, Error> =>
  pollForTerminalArtifact(
    services,
    ctx,
    jobId,
    normalizePollConfig({ timeoutMs, pollIntervalMs }),
    Date.now(),
  );

function normalizePollConfig(config: PollConfig): PollConfig {
  const timeoutMs = Number.isFinite(config.timeoutMs)
    ? Math.max(1, Math.floor(config.timeoutMs))
    : DEFAULT_WAIT_TIMEOUT_MS;
  const pollIntervalMs = Number.isFinite(config.pollIntervalMs)
    ? Math.max(50, Math.floor(config.pollIntervalMs))
    : DEFAULT_POLL_INTERVAL_MS;
  return { timeoutMs, pollIntervalMs };
}

export const enqueueAndAwaitIngestion = (
  input: IngestionJobInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<Artifact, Error> =>
  services.ingestionJobRepo
    .enqueue({
      workspaceId: ctx.workspaceId,
      input,
    })
    .andThen(({ job }) => waitForTerminalJob(services, ctx, job.id));
