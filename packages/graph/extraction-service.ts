import { fromNullable, match } from "@onrails/maybe";
import { errAsync, isErr, okAsync, type ResultAsync } from "@onrails/result";
import {
  type Chunk,
  failIfPartialPoolErrors,
  type IngestionTelemetryContext,
  type PartialPoolRun,
  resolveSidecarClient,
  type Settings,
  touchPhaseHeartbeat,
  voidMark,
} from "@renkonos/core";
import {
  createInferenceProvider,
  type InferenceProvider,
} from "@renkonos/inference";
import type { ChunkRepository } from "@renkonos/storage";
import {
  finalizeExtractedChunk,
  runChunkExtractionPipeline,
} from "./extraction-chunk-pipeline";
import { runExtractionPool } from "./extraction-fanout";
import { performExtraction } from "./extraction-prompt";
import {
  extractWithSidecar,
  type SidecarExtractionDeps,
} from "./extraction-sidecar";
import { HttpExtractionSidecar } from "./extraction-sidecar-client";
import type {
  ExtractChunkOptions,
  ExtractFromArtifactRunOptions,
  ExtractFromArtifactSummary,
  ExtractionResult,
  ExtractionServiceConstructorOptions,
} from "./extraction-types";

export type {
  ExtractedEntity,
  ExtractedRelation,
  ExtractFromArtifactOptions,
  ExtractFromArtifactSummary,
  ExtractionResult,
} from "./extraction-types";
export { ExtractionResultSchema } from "./extraction-types";

/** Options for {@link ExtractionService.extractChunks}. */
export type ExtractChunksOptions = {
  chunkRepo: ChunkRepository;
  model?: string;
  traceId?: string;
  /** Re-extract already-landed chunks too. Default false. */
  force?: boolean;
  concurrency?: number;
  signal?: AbortSignal;
  telemetryContext?: IngestionTelemetryContext;
};

/**
 * Builds the extraction-sidecar deps, if any. An injected client (tests) wins;
 * otherwise construct an {@link HttpExtractionSidecar} from
 * `settings.inference.extraction.sidecar`. Returns undefined when neither is
 * configured → callers fall back to the LLM extraction path unchanged.
 */
function resolveSidecarDeps(
  settings: Settings,
  inference: InferenceProvider,
  options: ExtractionServiceConstructorOptions,
): SidecarExtractionDeps | undefined {
  const cfg = settings.inference.extraction?.sidecar;
  const sidecar = resolveSidecarClient(
    options.sidecar,
    cfg,
    (c) =>
      new HttpExtractionSidecar({
        baseUrl: c.url,
        token: c.token,
        model: c.model,
      }),
  );
  return !sidecar
    ? undefined
    : { sidecar, inference, threshold: cfg?.threshold ?? 0.5 };
}

export class ExtractionService {
  readonly #inference: InferenceProvider;
  readonly #chunkRepo: ChunkRepository | undefined;
  readonly #sidecar: SidecarExtractionDeps | undefined;
  readonly #defaultModel: string | undefined;

  constructor(
    settings: Settings,
    options: ExtractionServiceConstructorOptions = {},
  ) {
    this.#inference = options.inference ?? createInferenceProvider(settings);
    this.#chunkRepo = options.chunkRepo;
    this.#sidecar = resolveSidecarDeps(settings, this.#inference, options);
    this.#defaultModel = settings.inference.extraction?.model;
  }

  /**
   * Runs extraction over raw text and returns the structured result WITHOUT
   * persisting anything — a dry-run preview. Backs the `extract` MCP tool so
   * an agent can see what would be extracted before committing to an ingest.
   */
  previewExtraction(
    text: string,
    model?: string,
    traceId?: string,
  ): ResultAsync<ExtractionResult, Error> {
    const resolvedModel = model ?? this.#defaultModel;
    return (
      this.#sidecar
        ? extractWithSidecar(this.#sidecar, text, resolvedModel, traceId)
        : performExtraction(this.#inference, text, resolvedModel, traceId)
    ).map((outcome) => outcome.result);
  }

  extractFromArtifact(
    artifactId: string,
    workspaceId: string,
    options: ExtractFromArtifactRunOptions = {},
  ): ResultAsync<ExtractFromArtifactSummary, Error> {
    const repo = this.#chunkRepo;
    return !repo
      ? errAsync(
          new Error(
            "ExtractionService was constructed without chunkRepo; pass one to use extractFromArtifact.",
          ),
        )
      : repo.findByArtifactId(artifactId, workspaceId).andThen((chunks) =>
          this.extractChunks(chunks, workspaceId, {
            chunkRepo: repo,
            model: options.model,
            traceId: options.traceId,
            force: options.force,
            concurrency: options.concurrency,
            signal: options.signal,
            telemetryContext: options.telemetryContext,
          }).andThen((run) =>
            this.#summarizeExtraction(run, artifactId, chunks.length),
          ),
        );
  }

  /**
   * The one chunk fan-out (see {@link runExtractionPool}), bound to this
   * service's `extract`. The ingest path maps the returned run to
   * warnings; `extractFromArtifact` applies its fail-on-partial policy.
   */
  extractChunks(
    chunks: Chunk[],
    workspaceId: string,
    options: ExtractChunksOptions,
  ): ResultAsync<PartialPoolRun<Chunk>, Error> {
    return runExtractionPool(
      chunks,
      workspaceId,
      (chunk) =>
        this.extract(chunk.content, workspaceId, chunk.id, {
          model: options.model,
          traceId: options.traceId,
          chunkRepo: options.chunkRepo,
          chunkIndex: chunk.index,
          telemetryContext: options.telemetryContext,
          signal: options.signal,
        }),
      {
        force: options.force,
        concurrency: options.concurrency,
        signal: options.signal,
      },
    );
  }

  #summarizeExtraction(
    run: Parameters<typeof failIfPartialPoolErrors>[0],
    artifactId: string,
    chunksTotal: number,
  ): ResultAsync<ExtractFromArtifactSummary, Error> {
    const summary = failIfPartialPoolErrors(run, "extraction");
    return isErr(summary)
      ? errAsync(summary.error)
      : okAsync({
          artifactId,
          chunksTotal,
          chunksExtracted: summary.value.completed,
          chunksSkipped:
            chunksTotal - summary.value.completed - summary.value.aborted,
        });
  }

  extract(
    text: string,
    workspaceId: string,
    chunkId: string,
    options: ExtractChunkOptions = {},
  ): ResultAsync<void, Error> {
    const model = options.model ?? this.#defaultModel;
    const ctx = fromNullable(options.telemetryContext);
    const provider = match(
      ctx,
      (c) => c.provider,
      () => undefined,
    );
    const providerModel = { provider, model };

    if (options.chunkRepo) {
      voidMark(
        options.chunkRepo.markExtractionStarted(
          chunkId,
          workspaceId,
          providerModel,
        ),
      );
    }
    touchPhaseHeartbeat(ctx, "extracting", options.chunkIndex, provider, model);

    return runChunkExtractionPipeline(
      {
        inference: this.#inference,
        sidecar: this.#sidecar,
        workspaceId,
        chunkId,
        model,
        traceId: options.traceId,
        chunkIndex: options.chunkIndex,
        chunkRepo: options.chunkRepo,
        telemetryCtx: ctx,
        signal: options.signal,
      },
      text,
    ).andThen(() =>
      finalizeExtractedChunk(
        options.chunkRepo,
        chunkId,
        workspaceId,
        providerModel,
      ),
    );
  }
}
