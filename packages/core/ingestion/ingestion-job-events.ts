import { z } from "zod";
import {
  metadataRecord,
  nullableCount,
  nullableDate,
  nullableString,
  nullableUuid,
} from "../lib/schema-kit";

export const InferenceEventPhaseSchema = z.enum([
  "embedding.chunk",
  "extraction.chunk",
  "extraction.persist",
  "chat.completion",
]);

export type InferenceEventPhase = z.infer<typeof InferenceEventPhaseSchema>;

export const InferenceEventStatusSchema = z.enum([
  "started",
  "succeeded",
  "failed",
  "timeout",
  "skipped",
]);

export type InferenceEventStatus = z.infer<typeof InferenceEventStatusSchema>;

export const WorkerHeartbeatMetadataSchema = z.object({
  currentPhase: z
    .enum(["fetching", "chunking", "embedding", "extracting"])
    .optional(),
  currentChunkIndex: z.number().int().nonnegative().optional(),
  totalChunks: z.number().int().nonnegative().optional(),
  completedChunks: z.number().int().nonnegative().optional(),
  failedChunks: z.number().int().nonnegative().optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
});

export type WorkerHeartbeatMetadata = z.infer<
  typeof WorkerHeartbeatMetadataSchema
>;

export const IngestionJobEventSchema = z.object({
  id: z.uuid(),
  jobId: z.uuid(),
  workspaceId: z.uuid(),
  artifactId: nullableUuid(),
  chunkId: nullableUuid(),
  chunkIndex: nullableCount(),
  phase: InferenceEventPhaseSchema,
  status: InferenceEventStatusSchema,
  provider: nullableString(),
  model: nullableString(),
  startedAt: nullableDate(),
  finishedAt: nullableDate(),
  durationMs: nullableCount(),
  inputChars: nullableCount(),
  outputChars: nullableCount(),
  estimatedInputTokens: nullableCount(),
  estimatedOutputTokens: nullableCount(),
  actualInputTokens: nullableCount(),
  actualOutputTokens: nullableCount(),
  costUsd: z.number().nonnegative().nullable(),
  entitiesCount: nullableCount(),
  relationsCount: nullableCount(),
  errorCode: nullableString(),
  errorMessage: nullableString(),
  metadata: metadataRecord(),
  createdAt: z.date(),
});

export type IngestionJobEvent = z.infer<typeof IngestionJobEventSchema>;

/** Rough token estimate (~4 chars per token) for provider-agnostic telemetry. */
export const estimateTokensFromChars = (chars: number): number =>
  Math.max(0, Math.ceil(chars / 4));

export type StartInferenceEvent = {
  jobId: string;
  workspaceId: string;
  artifactId?: string;
  chunkId?: string;
  chunkIndex?: number;
  phase: InferenceEventPhase;
  provider?: string;
  model?: string;
  inputChars?: number;
  metadata?: Record<string, unknown>;
};

export type SucceedInferenceEvent = {
  outputChars?: number;
  estimatedOutputTokens?: number;
  /** Real provider-reported usage (#107); prefer over estimates when present. */
  actualInputTokens?: number;
  actualOutputTokens?: number;
  costUsd?: number;
  entitiesCount?: number;
  relationsCount?: number;
  metadata?: Record<string, unknown>;
};

export type FailInferenceEvent = {
  error: Error;
  errorCode?: string;
  status?: Extract<InferenceEventStatus, "failed" | "timeout" | "skipped">;
  metadata?: Record<string, unknown>;
};

export type InferenceEventHandle = {
  eventId: string;
  startedAt: Date;
  input: StartInferenceEvent;
};

export type InferenceTelemetry = {
  start(input: StartInferenceEvent): Promise<InferenceEventHandle>;
  succeed(
    handle: InferenceEventHandle,
    output: SucceedInferenceEvent,
  ): Promise<void>;
  fail(handle: InferenceEventHandle, error: FailInferenceEvent): Promise<void>;
};
