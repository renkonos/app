import { type Maybe, match, none } from "@onrails/maybe";
import { okAsync, type ResultAsync } from "@onrails/result";
import {
  buildChunkTelemetryEvent,
  type InferenceEventHandle,
  type InferenceEventPhase,
  type IngestionTelemetryContext,
  telemetryFail,
  telemetryStartWithContext,
  telemetrySucceed,
  voidMark,
} from "@renkonos/core";
import type { InferenceProvider, TokenUsage } from "@renkonos/inference";
import type { ChunkRepository } from "@renkonos/storage";
import { persistExtractedData } from "./extraction-persist";
import { performExtraction } from "./extraction-prompt";
import {
  extractWithSidecar,
  type SidecarExtractionDeps,
} from "./extraction-sidecar";
import type { ChunkProviderModel, ExtractionResult } from "./extraction-types";

/**
 * Everything a single chunk's extraction needs. Telemetry is a Maybe —
 * every telemetry helper no-ops on `none()`, so the same pipeline serves
 * worker runs (with durable events) and direct tool calls (without).
 */
export type ChunkExtractionContext = {
  inference: InferenceProvider;
  /**
   * When set, extraction runs through the GLiNER+GLiREL sidecar with the LLM
   * as fallback; unset → the LLM path runs unchanged (#165).
   */
  sidecar?: SidecarExtractionDeps;
  workspaceId: string;
  chunkId: string;
  model?: string;
  traceId?: string;
  chunkIndex?: number;
  chunkRepo?: ChunkRepository;
  telemetryCtx: Maybe<IngestionTelemetryContext>;
  signal?: AbortSignal;
};

type ExtractionCounts = {
  entitiesCount: number;
  relationsCount: number;
  outputChars: number;
};

const countsFromExtraction = (
  extracted: ExtractionResult,
): ExtractionCounts => ({
  entitiesCount: extracted.entities.length,
  relationsCount: extracted.relations.length,
  outputChars:
    extracted.entities.length + extracted.relations.length > 0
      ? JSON.stringify(extracted).length
      : 0,
});

/** Real provider usage → succeed-event fields; empty when the LLM path was
 * skipped (sidecar) or the provider omitted a usage block. */
const usageFields = (usage: TokenUsage | undefined) =>
  !usage
    ? {}
    : {
        actualInputTokens: usage.promptTokens,
        actualOutputTokens: usage.completionTokens,
        ...(usage.costUsd != null ? { costUsd: usage.costUsd } : {}),
      };

const startPhase = (
  ctx: ChunkExtractionContext,
  inputChars: number,
  phase: InferenceEventPhase,
  metadata?: Record<string, unknown>,
): ResultAsync<Maybe<InferenceEventHandle>, Error> =>
  match(
    ctx.telemetryCtx,
    (c) =>
      telemetryStartWithContext(c, {
        ...buildChunkTelemetryEvent(
          c,
          ctx.workspaceId,
          ctx.chunkId,
          ctx.chunkIndex,
          inputChars,
          ctx.model,
        ),
        phase,
        ...(metadata ? { metadata } : {}),
      }),
    () => okAsync(none()),
  );

const failExtraction = (
  ctx: ChunkExtractionContext,
  handle: Maybe<InferenceEventHandle>,
  error: Error,
): Error => {
  voidMark(telemetryFail(ctx.telemetryCtx, handle, error));
  if (ctx.chunkRepo) {
    voidMark(
      ctx.chunkRepo.markExtractionFailed(
        [ctx.chunkId],
        error.message,
        ctx.workspaceId,
      ),
    );
  }
  return error;
};

const persistExtractedChunk = (
  ctx: ChunkExtractionContext,
  inputChars: number,
  extracted: ExtractionResult,
  counts: ExtractionCounts,
): ResultAsync<void, Error> =>
  startPhase(ctx, inputChars, "extraction.persist", {
    entitiesCount: counts.entitiesCount,
    relationsCount: counts.relationsCount,
  }).andThen((persistHandle) =>
    persistExtractedData(extracted, ctx.workspaceId, ctx.chunkId, ctx.inference)
      .andThen(() =>
        telemetrySucceed(ctx.telemetryCtx, persistHandle, {
          entitiesCount: counts.entitiesCount,
          relationsCount: counts.relationsCount,
        }),
      )
      .mapErr((error) => failExtraction(ctx, persistHandle, error)),
  );

export const runChunkExtractionPipeline = (
  ctx: ChunkExtractionContext,
  text: string,
): ResultAsync<void, Error> =>
  startPhase(ctx, text.length, "extraction.chunk").andThen((extractHandle) =>
    (ctx.sidecar
      ? extractWithSidecar(ctx.sidecar, text, ctx.model, ctx.traceId)
      : performExtraction(
          ctx.inference,
          text,
          ctx.model,
          ctx.traceId,
          ctx.signal,
        )
    )
      .andThen((outcome) => {
        const counts = countsFromExtraction(outcome.result);
        return telemetrySucceed(ctx.telemetryCtx, extractHandle, {
          ...counts,
          ...usageFields(outcome.usage),
        }).andThen(() =>
          persistExtractedChunk(ctx, text.length, outcome.result, counts),
        );
      })
      .mapErr((error) => failExtraction(ctx, extractHandle, error)),
  );

export const finalizeExtractedChunk = (
  chunkRepo: ChunkRepository | undefined,
  chunkId: string,
  workspaceId: string,
  providerModel: ChunkProviderModel,
): ResultAsync<void, Error> =>
  !chunkRepo
    ? okAsync(undefined)
    : chunkRepo.markExtracted([chunkId], workspaceId, providerModel);
