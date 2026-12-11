import { type Maybe, match, optional, some } from "@onrails/maybe";
import { okAsync, ResultAsync } from "@onrails/result";
import { logger } from "../lib/logger";
import type {
  InferenceEventHandle,
  InferenceTelemetry,
  StartInferenceEvent,
  SucceedInferenceEvent,
  WorkerHeartbeatMetadata,
} from "./ingestion-job-events";

/** Run wiring before `artifactId` is known — lifted to {@link IngestionTelemetryContext} via `Maybe`. */
export type IngestionTelemetryRunContext = {
  jobId: string;
  artifactId?: string;
  telemetry: InferenceTelemetry;
  heartbeat?: WorkerHeartbeatMetadata;
};

export type IngestionTelemetryContext = {
  jobId: string;
  artifactId: string;
  telemetry: InferenceTelemetry;
  provider?: string;
  heartbeat?: WorkerHeartbeatMetadata;
};

/**
 * Detaches a best-effort status/telemetry write from the caller's chain.
 * Errors are logged, never swallowed silently: a dropped mark used to be
 * invisible (the bug behind chunk progress never advancing), so any failure
 * here must at least leave a breadcrumb.
 */
export function voidMark(mark: ResultAsync<void, Error>): void {
  void mark.match(
    () => undefined,
    (error) => {
      logger.warn({ err: error.message }, "voidMark: detached write failed");
    },
  );
}

export const ingestionTelemetryContext = (
  runContext: IngestionTelemetryRunContext | undefined,
  provider?: string,
): Maybe<IngestionTelemetryContext> =>
  optional(runContext, (rc) =>
    optional(rc.artifactId, (artifactId) =>
      some({
        jobId: rc.jobId,
        artifactId,
        telemetry: rc.telemetry,
        heartbeat: rc.heartbeat,
        provider,
      }),
    ),
  );

type InferencePhase = WorkerHeartbeatMetadata["currentPhase"];

export function touchPhaseHeartbeat(
  ctx: Maybe<IngestionTelemetryContext>,
  phase: InferencePhase,
  chunkIndex: number | undefined,
  provider: string | undefined,
  model: string | undefined,
): void {
  match(
    ctx,
    (c) => {
      if (!c.heartbeat) return;
      c.heartbeat.currentPhase = phase;
      c.heartbeat.currentChunkIndex = chunkIndex;
      c.heartbeat.provider = provider;
      c.heartbeat.model = model;
    },
    () => undefined,
  );
}

const withTelemetryHandle = (
  ctx: Maybe<IngestionTelemetryContext>,
  handle: Maybe<InferenceEventHandle>,
  run: (
    telemetry: IngestionTelemetryContext["telemetry"],
    eventHandle: InferenceEventHandle,
  ) => ResultAsync<void, Error>,
): ResultAsync<void, Error> =>
  match(
    ctx,
    (c) =>
      match(
        handle,
        (h) => run(c.telemetry, h),
        () => okAsync(undefined),
      ),
    () => okAsync(undefined),
  );

export const telemetryStartWithContext = (
  ctx: IngestionTelemetryContext,
  event: StartInferenceEvent,
): ResultAsync<Maybe<InferenceEventHandle>, Error> =>
  ResultAsync.fromSafePromise(ctx.telemetry.start(event)).map(some);

export const telemetrySucceed = (
  ctx: Maybe<IngestionTelemetryContext>,
  handle: Maybe<InferenceEventHandle>,
  output: SucceedInferenceEvent,
): ResultAsync<void, Error> =>
  withTelemetryHandle(ctx, handle, (telemetry, h) =>
    ResultAsync.fromSafePromise(telemetry.succeed(h, output)),
  );

export const telemetryFail = (
  ctx: Maybe<IngestionTelemetryContext>,
  handle: Maybe<InferenceEventHandle>,
  error: Error,
): ResultAsync<void, Error> =>
  withTelemetryHandle(ctx, handle, (telemetry, h) =>
    ResultAsync.fromSafePromise(telemetry.fail(h, { error })),
  );

export type ChunkTelemetryEventBase = Omit<StartInferenceEvent, "phase">;

export const buildChunkTelemetryEvent = (
  ctx: IngestionTelemetryContext,
  workspaceId: string,
  chunkId: string,
  chunkIndex: number | undefined,
  inputChars: number,
  model: string | undefined,
): ChunkTelemetryEventBase => ({
  jobId: ctx.jobId,
  workspaceId,
  artifactId: ctx.artifactId,
  chunkId,
  chunkIndex,
  provider: ctx.provider,
  model,
  inputChars,
});
