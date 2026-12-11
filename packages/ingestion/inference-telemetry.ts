import { isErr } from "@onrails/result";
import {
  type FailInferenceEvent,
  findSqlStateCode,
  type InferenceEventHandle,
  type InferenceTelemetry,
  logger,
  type StartInferenceEvent,
  type SucceedInferenceEvent,
  sqlStateToErrorCode,
  toLoggableError,
} from "@renkonos/core";
import type {
  IngestionJobEventRepository,
  InsertIngestionJobEventInput,
} from "@renkonos/storage";
import {
  buildFailedEvent,
  buildStartedEvent,
  buildSucceededEvent,
} from "./inference-telemetry-events";

export type {
  FailInferenceEvent,
  InferenceEventHandle,
  InferenceTelemetry,
  StartInferenceEvent,
  SucceedInferenceEvent,
};

type InferenceTelemetryOptions = {
  eventRepo: IngestionJobEventRepository;
};

type WriteEvent = (event: InsertIngestionJobEventInput) => Promise<void>;

/**
 * Classifies by substring-matching the error message — brittle by nature,
 * but providers don't expose structured error codes consistently. Callers
 * that DO know the code pass `explicit`, which always wins. Database errors
 * are classified by SQLSTATE first: Drizzle's wrapper message dumps the
 * failing SQL + bound params, and substring-matching that once mislabeled a
 * deadlock as `tool_output_missing` because a param value contained "Tool"
 * (issue #200).
 */
const normalizeErrorCode = (error: Error, explicit?: string): string => {
  if (explicit) return explicit;
  const sqlState = findSqlStateCode(error);
  if (sqlState) return sqlStateToErrorCode(sqlState);
  const message = error.message.toLowerCase();
  if (message.includes("timeout") || message.includes("timed out")) {
    return "timeout";
  }
  if (message.includes("abort")) return "aborted";
  if (message.includes("empty")) return "empty_output";
  if (message.includes("tool")) return "tool_output_missing";
  if (message.includes("parse") || message.includes("malformed")) {
    return "parse_failed";
  }
  return "inference_failed";
};

const createWriteEvent =
  (eventRepo: IngestionJobEventRepository) =>
  async (event: InsertIngestionJobEventInput): Promise<void> => {
    const result = await eventRepo.insert(event);
    if (isErr(result)) {
      logger.warn(
        { err: result.error.message, phase: event.phase, jobId: event.jobId },
        "inference-telemetry: failed to persist event",
      );
    }
  };

const createStartHandler =
  (writeEvent: WriteEvent) =>
  async (input: StartInferenceEvent): Promise<InferenceEventHandle> => {
    const startedAt = new Date();
    const eventId = crypto.randomUUID();
    const row = buildStartedEvent(input, startedAt);
    // Fire-and-forget: don't serialize the (bigger, now batch-sized) LLM
    // call behind telemetry write latency. writeEvent already logs its own
    // failures, so nothing is silently dropped.
    void writeEvent({ ...row, id: eventId });
    logger.debug(
      {
        jobId: input.jobId,
        phase: input.phase,
        chunkId: input.chunkId,
        chunkIndex: input.chunkIndex,
        model: input.model,
        provider: input.provider,
      },
      "inference-telemetry.started",
    );
    return { eventId, startedAt, input };
  };

const createSucceedHandler =
  (writeEvent: WriteEvent) =>
  async (
    handle: InferenceEventHandle,
    output: SucceedInferenceEvent,
  ): Promise<void> => {
    await writeEvent(buildSucceededEvent(handle, output));
    logger.debug(
      {
        jobId: handle.input.jobId,
        phase: handle.input.phase,
        chunkId: handle.input.chunkId,
        durationMs: Date.now() - handle.startedAt.getTime(),
        entitiesCount: output.entitiesCount,
        relationsCount: output.relationsCount,
      },
      "inference-telemetry.succeeded",
    );
  };

const createFailHandler =
  (writeEvent: WriteEvent) =>
  async (
    handle: InferenceEventHandle,
    failure: FailInferenceEvent,
  ): Promise<void> => {
    const errorCode = normalizeErrorCode(failure.error, failure.errorCode);
    const status =
      failure.status ?? (errorCode === "timeout" ? "timeout" : "failed");
    await writeEvent(buildFailedEvent(handle, failure, errorCode, status));
    logger.warn(
      {
        jobId: handle.input.jobId,
        phase: handle.input.phase,
        chunkId: handle.input.chunkId,
        errorCode,
        err: toLoggableError(failure.error),
      },
      "inference-telemetry.failed",
    );
  };

export function createInferenceTelemetry(
  options: InferenceTelemetryOptions,
): InferenceTelemetry {
  const writeEvent = createWriteEvent(options.eventRepo);
  return {
    start: createStartHandler(writeEvent),
    succeed: createSucceedHandler(writeEvent),
    fail: createFailHandler(writeEvent),
  };
}
