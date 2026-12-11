import { type Maybe, match, none } from "@onrails/maybe";
import { errAsync, okAsync, type ResultAsync, trySync } from "@onrails/result";
import {
  asyncAfter,
  buildChunkTelemetryEvent,
  type Embedding,
  EmbeddingSchema,
  type InferenceEventHandle,
  type IngestionTelemetryContext,
  type IngestionWarning,
  ingestionTelemetryContext,
  normalizeConcurrency,
  type PartialPoolRun,
  runPartialPool,
  telemetryFail,
  telemetryStartWithContext,
  telemetrySucceed,
  toBatches,
  touchPhaseHeartbeat,
  voidMark,
} from "@renkonos/core";
import type { InferenceProvider } from "@renkonos/inference";
import type { ChunkRepository, EmbeddingRepository } from "@renkonos/storage";
import type { IngestionRunContext } from "./ingest-run-context";

type ChunkLike = { id: string; content: string; index?: number };

/**
 * Bounds simultaneous embedding LLM calls. Mirrors the graph-extraction
 * pool next door (`optional-graph.ts`) — before this, every chunk's
 * embed call fired at once, so a 500-chunk artifact meant 500
 * concurrent requests against the provider.
 */
const DEFAULT_EMBED_CONCURRENCY = 4;

/**
 * Chunks per `embedBatch` POST. Overridable via
 * `settings.inference.embedding.batchSize` (RENKONOS_EMBEDDING_BATCH_SIZE).
 */
const DEFAULT_EMBED_BATCH_SIZE = 32;

export type EmbedAndPersistPartialParams = {
  inference: InferenceProvider;
  embeddingRepo: EmbeddingRepository;
  chunkRepo: ChunkRepository;
  workspaceId: string;
  chunkData: ChunkLike[];
  embeddingModel: string;
  concurrency?: number;
  batchSize?: number;
  traceId?: string;
  signal?: AbortSignal;
  runContext?: IngestionRunContext;
  embeddingProvider?: string;
  /**
   * Batch-persist seam: when set, vectors are collected in memory and handed
   * here once after the pool drains, instead of being inserted per batch.
   * Lets the re-embed backfill replace stale vectors atomically (insert new
   * + delete old in one tx). A failure here fails the whole call before any
   * chunk status is written.
   */
  persistEmbeddings?: (batch: Embedding[]) => ResultAsync<void, Error>;
};

type EmbedChunkContext = {
  inference: InferenceProvider;
  embeddingRepo: EmbeddingRepository;
  embeddingModel: string;
  embeddingProvider?: string;
  traceId?: string;
  chunkRepo: ChunkRepository;
  workspaceId: string;
  telemetryCtx: Maybe<IngestionTelemetryContext>;
  /** Defers persistence to the batch seam; absent → per-batch createMany. */
  collect?: (embedding: Embedding) => void;
};

/**
 * One start/success(or fail) telemetry event pair per batch — not per
 * chunk. `chunkId`/`chunkIndex` on the event represent the batch's first
 * chunk; the full member list rides in `metadata.chunkIds`.
 */
const startBatchEmbedTelemetry = (
  batch: ChunkLike[],
  ctx: EmbedChunkContext,
): ResultAsync<Maybe<InferenceEventHandle>, Error> => {
  const first = batch[0];
  const inputChars = batch.reduce((sum, c) => sum + c.content.length, 0);
  touchPhaseHeartbeat(
    ctx.telemetryCtx,
    "embedding",
    first?.index,
    ctx.embeddingProvider,
    ctx.embeddingModel,
  );
  return match(
    ctx.telemetryCtx,
    (c) =>
      telemetryStartWithContext(c, {
        ...buildChunkTelemetryEvent(
          c,
          ctx.workspaceId,
          first?.id ?? "",
          first?.index,
          inputChars,
          ctx.embeddingModel,
        ),
        phase: "embedding.chunk",
        metadata: { batchSize: batch.length, chunkIds: batch.map((c) => c.id) },
      }),
    () => okAsync(none()),
  );
};

const insertEmbeddings = (
  ctx: EmbedChunkContext,
  batch: ChunkLike[],
  vectors: number[][],
): ResultAsync<void, Error> =>
  asyncAfter(
    trySync(() =>
      batch.map((chunk, i) =>
        EmbeddingSchema.parse({
          id: crypto.randomUUID(),
          workspaceId: ctx.workspaceId,
          chunkId: chunk.id,
          vector: vectors[i],
          model: ctx.embeddingModel,
        }),
      ),
    ),
    (validated) => {
      if (ctx.collect) {
        for (const embedding of validated) ctx.collect(embedding);
        return okAsync(undefined);
      }
      return ctx.embeddingRepo.createMany(validated);
    },
  );

/**
 * Embed one batch and persist its vectors in one `createMany` insert.
 * Batch-level inference failures (including a provider returning the
 * wrong vector count) surface as the task's Err so the partial pool
 * collects them — the whole batch's chunks are marked failed/retriable
 * together; other batches are unaffected. Telemetry succeed fires after
 * the LLM call (an insert failure is an infra problem, not an inference
 * one).
 */
const embedAndInsertBatch = (
  batch: ChunkLike[],
  ctx: EmbedChunkContext,
): ResultAsync<void, Error> => {
  for (const chunk of batch) {
    voidMark(
      ctx.chunkRepo.markEmbeddingStarted(chunk.id, ctx.workspaceId, {
        provider: ctx.embeddingProvider,
        model: ctx.embeddingModel,
      }),
    );
  }
  return startBatchEmbedTelemetry(batch, ctx).andThen((handle) =>
    ctx.inference
      .embedBatch(
        batch.map((c) => c.content),
        {
          model: ctx.embeddingModel,
          traceId: ctx.traceId,
          inputType: "document",
        },
      )
      .andThen((vectors) =>
        vectors.length === batch.length
          ? okAsync<number[][], Error>(vectors)
          : errAsync<number[][], Error>(
              new Error(
                `embedBatch returned ${vectors.length} vectors for ${batch.length} chunks`,
              ),
            ),
      )
      .andThen((vectors) => {
        voidMark(
          telemetrySucceed(ctx.telemetryCtx, handle, {
            outputChars: 0,
            metadata: { vectorDimension: vectors[0]?.length ?? 0 },
          }),
        );
        return insertEmbeddings(ctx, batch, vectors);
      })
      .orElse((error) => {
        voidMark(telemetryFail(ctx.telemetryCtx, handle, error));
        return errAsync<void, Error>(error);
      }),
  );
};

/**
 * Chunk-status writes are awaited, not fire-and-forget: the dashboard's
 * progress reads `embedding_status`, so dropping the UPDATE leaves the
 * vector persisted but the chunk stuck at 'pending'. A DB write failure
 * here is a real Error and should propagate, unlike per-batch inference
 * failures collected by the pool.
 */
const finalizeChunkStatuses = (
  ctx: EmbedChunkContext,
  persisted: string[],
  run: PartialPoolRun<ChunkLike[]>,
): ResultAsync<void, Error> => {
  const providerModel = {
    provider: ctx.embeddingProvider,
    model: ctx.embeddingModel,
  };
  const markEmbedded =
    persisted.length > 0
      ? ctx.chunkRepo.markEmbedded(persisted, ctx.workspaceId, providerModel)
      : okAsync<void, Error>(undefined);
  const failedIds = run.failures.flatMap((failure) =>
    failure.item.map((chunk) => chunk.id),
  );
  return markEmbedded.andThen(() =>
    failedIds.length === 0
      ? okAsync(undefined)
      : ctx.chunkRepo.markEmbeddingFailed(
          failedIds,
          run.failures[0]?.error.message ?? "embedding failed",
          ctx.workspaceId,
        ),
  );
};

const buildEmbedWarnings = (
  batches: ChunkLike[][],
  run: PartialPoolRun<ChunkLike[]>,
  totalChunks: number,
): IngestionWarning[] => {
  const warnings: IngestionWarning[] = [];
  const failedChunks = run.failures.reduce(
    (sum, failure) => sum + failure.item.length,
    0,
  );
  if (failedChunks > 0) {
    warnings.push({
      code: "embedding_partial",
      message: run.failures[0]?.error.message ?? "some chunks failed to embed",
      failedChunks,
      totalChunks,
    });
  }
  if (run.aborted > 0) {
    // Batches [0, run.processed) were attempted; the rest never started.
    const abortedChunks = batches
      .slice(run.processed)
      .reduce((sum, batch) => sum + batch.length, 0);
    warnings.push({
      code: "aborted",
      message: `caller aborted mid-embed; ${abortedChunks} chunk(s) stayed 'pending' for retry`,
    });
  }
  return warnings;
};

const touchEmbedHeartbeat = (
  telemetryCtx: Maybe<IngestionTelemetryContext>,
  persistedCount: number,
  failedCount: number,
): void => {
  match(
    telemetryCtx,
    (ctx) => {
      if (!ctx.heartbeat) return;
      ctx.heartbeat.completedChunks = persistedCount;
      ctx.heartbeat.failedChunks = failedCount;
    },
    () => undefined,
  );
};

export function embedAndPersistPartial(
  params: EmbedAndPersistPartialParams,
): ResultAsync<IngestionWarning[], Error> {
  const telemetryCtx = ingestionTelemetryContext(
    params.runContext,
    params.embeddingProvider,
  );
  const collected: Embedding[] = [];
  const ctx: EmbedChunkContext = {
    inference: params.inference,
    embeddingRepo: params.embeddingRepo,
    embeddingModel: params.embeddingModel,
    embeddingProvider: params.embeddingProvider,
    traceId: params.traceId,
    chunkRepo: params.chunkRepo,
    workspaceId: params.workspaceId,
    telemetryCtx,
    collect: params.persistEmbeddings
      ? (embedding) => collected.push(embedding)
      : undefined,
  };
  const persisted: string[] = [];
  const batchSize = params.batchSize ?? DEFAULT_EMBED_BATCH_SIZE;
  const batches = toBatches(params.chunkData, batchSize);
  const concurrency = normalizeConcurrency(
    params.concurrency,
    DEFAULT_EMBED_CONCURRENCY,
    batches.length,
  );
  return runPartialPool(
    batches,
    concurrency,
    (batch) =>
      embedAndInsertBatch(batch, ctx).map(() => {
        for (const chunk of batch) persisted.push(chunk.id);
        return undefined;
      }),
    { signal: params.signal },
  ).andThen((run) => {
    const persist =
      params.persistEmbeddings && collected.length > 0
        ? params.persistEmbeddings(collected)
        : okAsync<void, Error>(undefined);
    return persist.andThen(() =>
      finalizeChunkStatuses(ctx, persisted, run).map(() => {
        const failedChunks = run.failures.reduce(
          (sum, failure) => sum + failure.item.length,
          0,
        );
        touchEmbedHeartbeat(telemetryCtx, persisted.length, failedChunks);
        return buildEmbedWarnings(batches, run, params.chunkData.length);
      }),
    );
  });
}
