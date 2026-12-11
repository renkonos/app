import {
  estimateTokensFromChars,
  type FailInferenceEvent,
  type InferenceEventHandle,
  type StartInferenceEvent,
  type SucceedInferenceEvent,
} from "@renkonos/core";
import type { InsertIngestionJobEventInput } from "@renkonos/storage";

type EventStatus = InsertIngestionJobEventInput["status"];

/**
 * Common shape shared by started/succeeded/failed events: identity +
 * input-side measurements from the StartInferenceEvent, with every
 * output-side field nulled. The per-status builders override what they
 * know.
 */
const baseEvent = (
  input: StartInferenceEvent,
  status: EventStatus,
  startedAt: Date,
): InsertIngestionJobEventInput => ({
  jobId: input.jobId,
  workspaceId: input.workspaceId,
  artifactId: input.artifactId ?? null,
  chunkId: input.chunkId ?? null,
  chunkIndex: input.chunkIndex ?? null,
  phase: input.phase,
  status,
  provider: input.provider ?? null,
  model: input.model ?? null,
  startedAt,
  finishedAt: null,
  durationMs: null,
  inputChars: input.inputChars ?? null,
  outputChars: null,
  estimatedInputTokens:
    input.inputChars != null ? estimateTokensFromChars(input.inputChars) : null,
  estimatedOutputTokens: null,
  actualInputTokens: null,
  actualOutputTokens: null,
  costUsd: null,
  entitiesCount: null,
  relationsCount: null,
  errorCode: null,
  errorMessage: null,
  metadata: input.metadata ?? {},
});

export const buildStartedEvent = (
  input: StartInferenceEvent,
  startedAt: Date = new Date(),
): InsertIngestionJobEventInput => baseEvent(input, "started", startedAt);

export function buildSucceededEvent(
  handle: InferenceEventHandle,
  output: SucceedInferenceEvent,
): InsertIngestionJobEventInput {
  const finishedAt = new Date();
  const estimatedOutputTokens =
    output.estimatedOutputTokens ??
    (output.outputChars != null
      ? estimateTokensFromChars(output.outputChars)
      : null);
  return {
    ...baseEvent(handle.input, "succeeded", handle.startedAt),
    id: crypto.randomUUID(),
    finishedAt,
    durationMs: finishedAt.getTime() - handle.startedAt.getTime(),
    outputChars: output.outputChars ?? null,
    estimatedOutputTokens,
    actualInputTokens: output.actualInputTokens ?? null,
    actualOutputTokens: output.actualOutputTokens ?? null,
    costUsd: output.costUsd ?? null,
    entitiesCount: output.entitiesCount ?? null,
    relationsCount: output.relationsCount ?? null,
    metadata: {
      ...(handle.input.metadata ?? {}),
      ...(output.metadata ?? {}),
      startedEventId: handle.eventId,
    },
  };
}

export function buildFailedEvent(
  handle: InferenceEventHandle,
  failure: FailInferenceEvent,
  errorCode: string,
  status: "failed" | "timeout" | "skipped",
): InsertIngestionJobEventInput {
  const finishedAt = new Date();
  return {
    ...baseEvent(handle.input, status, handle.startedAt),
    id: crypto.randomUUID(),
    finishedAt,
    durationMs: finishedAt.getTime() - handle.startedAt.getTime(),
    errorCode,
    errorMessage: failure.error.message,
    metadata: {
      ...(handle.input.metadata ?? {}),
      ...(failure.metadata ?? {}),
      startedEventId: handle.eventId,
    },
  };
}
