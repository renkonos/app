import { copyFile, mkdir } from "node:fs/promises";
import { fromNullable, type Maybe, match } from "@onrails/maybe";
import {
  errAsync,
  fromSafePromise,
  isErr,
  okAsync,
  ResultAsync,
} from "@onrails/result";
import { Railway } from "@onrails/result/railway";
import {
  type Artifact,
  ArtifactSchema,
  artifactTypeForPath,
  type Chunk,
  ChunkSchema,
  fromResult,
  type InferenceProviderType,
  type IngestionWarning,
  ingestionTelemetryContext,
  type OccurredAtSource,
  type Settings,
  toError,
  touchPhaseHeartbeat,
  withSourceTrust,
} from "@renkonos/core";
import {
  detectOriginalKind,
  MAX_UPLOAD_BYTES,
  originalPath,
  originalsDir,
} from "@renkonos/core/uploads";
import { ExtractionService } from "@renkonos/graph";
import {
  createInferenceProvider,
  type InferenceProvider,
  resolveExtractionConcurrency,
} from "@renkonos/inference";
import type {
  ArtifactRepository,
  ChunkRepository,
  EmbeddingRepository,
  EntityRepository,
} from "@renkonos/storage";
import {
  WebExtractorClient,
  type WebFetcher,
  WebFetcherService,
} from "@renkonos/web";
import { type ChunkMeta, TextChunker } from "./chunker";
import { embedAndPersistPartial } from "./embed-partial";
import type { IngestionRunContext } from "./ingest-run-context";
import {
  maybeOccurredAt,
  parseEventDate,
  resolveOccurredAt,
} from "./occurred-at";
import { maybeExtractGraphWarnings } from "./optional-graph";
import { deleteStagedUpload } from "./upload-staging";

export type IngestWarning = IngestionWarning;

/** Narrowed views of the option bags the chunk/embed resolvers read. */
type EmbeddingModelOverride = { embeddingModel?: string };
type ChunkerOverride = { chunkSize?: number; chunkOverlap?: number };

type IngestPersistedArtifact = {
  artifact: Artifact;
  chunks: Chunk[];
  isNew: boolean;
};

export type IngestResult = {
  artifact: Artifact;
  warnings: IngestWarning[];
  /**
   * When `true`, the call collided with a previously-ingested artifact
   * matching the (workspace_id, content_hash) UNIQUE — embedding and graph
   * extraction were skipped and the existing artifact was returned. This
   * is the idempotency contract: same content + same workspace = same
   * artifact, no duplicate work, no duplicate rows.
   */
  resumed: boolean;
};

/**
 * Knobs shared by every ingest kind — declared once, extended per kind.
 * The worker's `baseIngestOptions` builds exactly this shape from a job
 * row; per-kind dispatch adds only the source fields.
 */
export interface IngestCommonOptions {
  workspaceId: string;
  embeddingModel?: string;
  completionModel?: string;
  extractionProvider?: InferenceProviderType;
  /**
   * Whether to perform graph extraction (entities/relations)
   */
  extractGraph?: boolean;
  traceId?: string;
  /**
   * Per-call chunker overrides. When either is set, a fresh TextChunker is
   * built for this ingestion only — the service's default chunker is left
   * intact. Surface these in dashboards as advanced controls; leave unset to
   * use whatever chunker the service was constructed with.
   */
  chunkSize?: number;
  chunkOverlap?: number;
  /**
   * Cancellation signal threaded through every phase that does
   * non-trivial work (the outbound web fetch, embedding LLM calls, graph
   * extraction LLM calls). We bail at each phase boundary and stop
   * scheduling new work, so a disconnected caller doesn't keep burning
   * compute or writing rows after it gave up.
   */
  signal?: AbortSignal;
  /**
   * Fired once the artifact + chunks have committed to Postgres,
   * before the embedding / graph-extraction phases run. The
   * job-worker uses this hook to write `artifact_id` onto the
   * `ingestion_jobs` row mid-flight so the dashboard's progress
   * query can find chunks while the job is still 'running'. Errors
   * are swallowed by the caller — this is best-effort instrumentation,
   * not part of the ingest atomicity contract.
   */
  onArtifactCreated?: (artifactId: string) => Promise<void> | void;
  runContext?: IngestionRunContext;
}

/**
 * Original PDF/Markdown bytes staged on the shared volume, to be promoted
 * to `originals/<artifactId>.<ext>` once the artifact row lands (#196).
 */
export type IngestOriginal = {
  stagedPath: string;
  mimeType: string;
  /**
   * Delete the staged file after promoting (web path, where staging exists
   * only for this hand-off). The upload path leaves it — the job worker's
   * success-finalize owns that file's cleanup, and a retry after a late
   * failure still needs it.
   */
  cleanupStaged?: boolean;
};

export interface IngestOptions extends IngestCommonOptions {
  title: string;
  type: string;
  content: string;
  metadata?: Record<string, unknown>;
  original?: IngestOriginal;
  /**
   * Event time for the artifact — when the content is about, as opposed to
   * now, which is when we're ingesting it (issue #250). Per-source paths pass
   * the best structural signal they have (git author date, HTTP publish
   * metadata, file mtime); frontmatter in the content is read here. Absent
   * means "no signal", and reads fall back to `createdAt`.
   */
  occurredAt?: Date;
  /** Which signal {@link occurredAt} came from; defaults to `explicit`. */
  occurredAtSource?: OccurredAtSource;
}

export interface IngestWebOptions extends IngestCommonOptions {
  url: string;
  title?: string; // Optional override
  /** Extra provenance merged into artifact metadata (e.g. repo/path). */
  metadata?: Record<string, unknown>;
}

export interface IngestionServiceOptions {
  chunker?: TextChunker;
  inference?: InferenceProvider;
  extractionService?: ExtractionService;
  /**
   * Override the default fetcher selection. The default selects between
   * in-process Readability (`WebFetcherService`) and the HTTP sidecar
   * (`WebExtractorClient`) based on whether `settings.web.extractorService`
   * is set. Pass an explicit fetcher here to force one path — the
   * dashboard inline ingestion path uses this to pin in-process even
   * when the worker process has the sidecar configured.
   */
  webFetcher?: WebFetcher;
  /**
   * Required by `updateArtifactContent` to sweep entities orphaned when a
   * revised artifact's old evidence is cascaded away. Optional here because
   * the create/ingest paths never touch entity rows directly (extraction
   * goes through the ExtractionService); only the in-place-update path needs
   * it. Wired in the ingestion worker; absent everywhere else.
   */
  entityRepo?: EntityRepository;
}

export interface IngestUpdateOptions extends IngestCommonOptions {
  /** The existing artifact to replace content on, in place. */
  artifactId: string;
  content: string;
  /** Optional title / type / metadata overrides; left as-is when unset. */
  title?: string;
  type?: string;
  metadata?: Record<string, unknown>;
}

export class IngestionService {
  readonly #artifactRepo: ArtifactRepository;
  readonly #chunkRepo: ChunkRepository;
  readonly #embeddingRepo: EmbeddingRepository;
  readonly #entityRepo: EntityRepository | undefined;
  readonly #chunker: TextChunker;
  readonly #inference: InferenceProvider;
  readonly #extractionService: Maybe<ExtractionService>;
  readonly #webFetcher: WebFetcher;
  readonly #settings: Settings;
  readonly #extractionModel: string | undefined;
  readonly #extractionProvider: InferenceProviderType | undefined;
  readonly #extractionConcurrency: number | undefined;
  readonly #embedBatchSize: number | undefined;

  constructor(
    artifactRepo: ArtifactRepository,
    chunkRepo: ChunkRepository,
    embeddingRepo: EmbeddingRepository,
    settings: Settings,
    options: IngestionServiceOptions = {},
  ) {
    this.#settings = settings;
    this.#artifactRepo = artifactRepo;
    this.#chunkRepo = chunkRepo;
    this.#embeddingRepo = embeddingRepo;
    this.#entityRepo = options.entityRepo;
    this.#chunker = options.chunker ?? new TextChunker();
    this.#inference = options.inference ?? createInferenceProvider(settings);
    this.#extractionService = fromNullable(options.extractionService);
    // Fetcher selection precedence:
    //   1. Explicit `options.webFetcher` (dashboard inline path passes one
    //      to pin in-process; tests inject mocks here too).
    //   2. `settings.web.extractorService` (HTTP sidecar — worker opt-in
    //      via RENKONOS_WEB_EXTRACTOR_URL + RENKONOS_WEB_EXTRACTOR_TOKEN).
    //   3. In-process `WebFetcherService` (legacy default).
    // SSRF guard threads through `settings.web.allowPrivateFetch`. The
    // sidecar applies it server-side; the in-process path applies it
    // here. Either way, config flows from one settings source.
    this.#webFetcher = options.webFetcher ?? buildWebFetcher(settings);
    // Per-task extraction defaults from settings (env-driven via
    // RENKONOS_EXTRACTION_MODEL / RENKONOS_EXTRACTION_CONCURRENCY). The
    // worker process opts into a smaller / faster model + higher
    // concurrency for graph extraction without affecting the dashboard
    // chat agent's own model. Per-call IngestOptions still win.
    this.#extractionModel = settings.inference.extraction?.model;
    this.#extractionProvider = settings.inference.extraction?.provider;
    this.#extractionConcurrency = resolveExtractionConcurrency(settings);
    // RENKONOS_EMBEDDING_BATCH_SIZE; embedAndPersistPartial defaults to 32
    // when unset.
    this.#embedBatchSize = settings.inference.embedding?.batchSize;
  }

  /**
   * Ingests a web page from a URL.
   */
  ingestWeb(options: IngestWebOptions): ResultAsync<IngestResult, Error> {
    // Everything but the source fields passes straight through — including
    // `signal` (embedding/extraction bail on disconnect, not just the fetch)
    // and `runContext` (heartbeat + telemetry).
    const { url, title, metadata, ...common } = options;
    return this.#webFetcher
      .fetch(url, { signal: options.signal })
      .andThen((page) => {
        const path =
          typeof metadata?.path === "string" ? metadata.path : undefined;
        // HTTP repo ingest tags files with metadata.path — treat them as
        // code/markdown like the git expander, not generic web pages.
        const type = path ? artifactTypeForPath(path) : "web";
        return this.ingest({
          ...common,
          title: title || page.title,
          type,
          content: page.content,
          original: page.original && {
            ...page.original,
            cleanupStaged: true,
          },
          // Trust stays `web` (URL-fetched); artifact `type` may be code/markdown.
          metadata: withSourceTrust(
            {
              url: page.url,
              excerpt: page.excerpt,
              byline: page.byline,
              siteName: page.siteName,
              ...metadata,
            },
            "web",
          ),
          // The page's own declared publication date, when it has one:
          // event time for an article is when it was published, not when
          // we fetched it (issue #250).
          ...maybeOccurredAt(
            parseEventDate(page.publishedTime),
            "http_published",
          ),
        });
      });
  }

  /**
   * Runs the full ingestion pipeline for a piece of content.
   *
   * Atomicity contract:
   *   - Artifact + initial chunks land in a single transaction (via
   *     `artifactRepo.createWithChunks`). A chunk-insert failure rolls
   *     back the artifact too — no orphan artifacts with no chunks.
   *   - On `(workspace_id, content_hash)` collision, the call short-
   *     circuits: embedding + graph extraction are skipped and the
   *     existing artifact is returned with `resumed: true`. Same
   *     content + same workspace = same artifact, so dashboard retries
   *     no longer create duplicates.
   *
   * Failure semantics:
   *   - Per-chunk embedding failures are tracked on `chunks` and
   *     surface as a non-fatal `embedding_partial` warning. The
   *     artifact stays valid (the embedded chunks are searchable).
   *   - Graph-extraction failures are non-fatal: caught, logged on the
   *     warnings array as `extraction_failed`, and the artifact is
   *     returned successfully. The graph can be backfilled later.
   */
  ingest(options: IngestOptions): ResultAsync<IngestResult, Error> {
    return this.#ingestRailway(options, crypto.randomUUID());
  }

  /**
   * Re-ingests revised content into an *existing* artifact, in place
   * (issue #26). Identity stays the artifact id, so search hits and graph
   * references that point at it survive the revision instead of forking
   * into a duplicate row.
   *
   * Flow:
   *   1. Resolve the target artifact. Missing → Err.
   *   2. If the new content hashes identically to the current content, the
   *      revision is a no-op — return the existing artifact with
   *      `resumed: true`, skipping all re-derivation.
   *   3. Otherwise: delete the old chunks (FK cascade clears their
   *      embeddings + evidence), update the artifact row's content/hash,
   *      re-chunk + re-embed + re-extract under the same id, then sweep
   *      entities orphaned by the now-deleted evidence.
   *
   * Cascade-cleanup needs `entityRepo`; constructing the service without
   * it and calling this method is a wiring error and fails fast.
   */
  updateArtifactContent(
    options: IngestUpdateOptions,
  ): ResultAsync<IngestResult, Error> {
    const entityRepo = this.#entityRepo;
    if (!entityRepo) {
      return errAsync(
        new Error(
          "updateArtifactContent requires an entityRepo for orphan cleanup; construct IngestionService with options.entityRepo",
        ),
      );
    }
    const newHash = Bun.hash(options.content).toString();
    return this.#artifactRepo
      .findById(options.artifactId, options.workspaceId)
      .andThen((existing) => {
        if (!existing) {
          return errAsync<IngestResult, Error>(
            new Error(
              `updateArtifactContent: artifact ${options.artifactId} not found in workspace ${options.workspaceId}`,
            ),
          );
        }
        if (existing.contentHash === newHash) {
          // Content is unchanged, so none of the derived work needs redoing —
          // but descriptor overrides still have to land. Returning `existing`
          // unconditionally used to drop them silently, which made "resend the
          // same body with a new title" report success and change nothing.
          const descriptors = {
            title: options.title,
            type: options.type,
            metadata: options.metadata,
          };
          const hasDescriptorChange = Object.values(descriptors).some(
            (v) => v !== undefined,
          );
          return hasDescriptorChange
            ? this.#artifactRepo
                .patch(options.artifactId, options.workspaceId, descriptors)
                .map((artifact) => ({ artifact, warnings: [], resumed: true }))
            : okAsync<IngestResult, Error>({
                artifact: existing,
                warnings: [],
                resumed: true,
              });
        }
        return this.#replaceArtifactContent(newHash, options, entityRepo);
      });
  }

  #replaceArtifactContent(
    newHash: string,
    options: IngestUpdateOptions,
    entityRepo: EntityRepository,
  ): ResultAsync<IngestResult, Error> {
    const { workspaceId, artifactId } = options;
    return this.#resolveIngestEmbeddingModel(options).andThen(
      (embeddingModel) =>
        this.#resolveIngestChunker(options).andThen((chunker) =>
          fromResult(chunker.chunkWithMeta(options.content)).andThen(
            (chunkMetas) => {
              const chunkData = this.#parseIngestChunks(
                { id: artifactId, workspaceId },
                chunkMetas,
              );
              // Delete stale chunks + update content/hash + insert fresh chunks
              // in one transaction. A failure rolls back the content update too,
              // so a retry still sees the OLD hash and re-chunks rather than
              // short-circuiting on a hash match with zero chunks.
              return this.#artifactRepo
                .replaceContentWithChunks(
                  artifactId,
                  workspaceId,
                  {
                    content: options.content,
                    contentHash: newHash,
                    title: options.title,
                    type: options.type,
                    metadata: options.metadata,
                  },
                  chunkData,
                )
                .andThen(({ artifact: updated, chunks }) =>
                  this.#runEmbedAndExtract(
                    { artifact: updated, chunks, isNew: true },
                    embeddingModel,
                    this.#updateEmbedExtractOptions(updated, options),
                  ).andThen((warnings) =>
                    // Sweep entities left with no evidence after the old
                    // evidence cascaded away with the replaced chunks.
                    entityRepo.deleteOrphans(workspaceId).map(() => ({
                      artifact: updated,
                      warnings,
                      resumed: false,
                    })),
                  ),
                );
            },
          ),
        ),
    );
  }

  /**
   * Projects the update options onto the IngestOptions shape that the
   * shared embed/extract phase consumes. Title/type/content come from the
   * already-updated artifact so the phase sees the revised values.
   */
  #updateEmbedExtractOptions(
    updated: Artifact,
    options: IngestUpdateOptions,
  ): IngestOptions {
    const { artifactId, content, title, type, metadata, ...common } = options;
    return {
      ...common,
      workspaceId: updated.workspaceId,
      title: updated.title,
      type: updated.type,
      content: updated.content,
      metadata: updated.metadata,
    };
  }

  #resolveIngestEmbeddingModel(
    options: EmbeddingModelOverride,
  ): ResultAsync<string, Error> {
    return options.embeddingModel
      ? okAsync(options.embeddingModel)
      : fromResult(this.#inference.getDefaultEmbeddingModel());
  }

  #resolveIngestChunker(
    options: ChunkerOverride,
  ): ResultAsync<TextChunker, Error> {
    return options.chunkSize !== undefined || options.chunkOverlap !== undefined
      ? ResultAsync.fromResult(
          TextChunker.create({
            chunkSize: options.chunkSize,
            chunkOverlap: options.chunkOverlap,
          }),
        )
      : okAsync(this.#chunker);
  }

  #parseIngestArtifact(options: IngestOptions, artifactId: string): Artifact {
    const { occurredAt, occurredAtSource } = resolveOccurredAt({
      explicit: options.occurredAt,
      explicitSource: options.occurredAtSource,
      content: options.content,
    });
    return ArtifactSchema.parse({
      id: artifactId,
      workspaceId: options.workspaceId,
      type: options.type,
      title: options.title,
      content: options.content,
      contentHash: Bun.hash(options.content).toString(),
      metadata: withSourceTrust(options.metadata ?? {}, options.type),
      occurredAt,
      occurredAtSource,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  #parseIngestChunks(
    artifact: Pick<Artifact, "id" | "workspaceId">,
    chunkMetas: ChunkMeta[],
  ): Chunk[] {
    return chunkMetas.map((meta, index) =>
      ChunkSchema.parse({
        id: crypto.randomUUID(),
        workspaceId: artifact.workspaceId,
        artifactId: artifact.id,
        content: meta.content,
        index,
        metadata: {
          kind: meta.kind,
          headingPath: meta.headingPath,
          startOffset: meta.startOffset,
          endOffset: meta.endOffset,
          overlapChars: meta.overlapChars,
        },
      }),
    );
  }

  #ingestRailway(
    options: IngestOptions,
    artifactId: string,
  ): ResultAsync<IngestResult, Error> {
    return (
      Railway.fromAsync("embeddingModel", () =>
        this.#resolveIngestEmbeddingModel(options),
      )
        .fromAsync("chunker", () => this.#resolveIngestChunker(options))
        // Schema validations are sync but can throw on bad input —
        // fromSync catches and routes the throw into the workflow's Err.
        .fromSync(
          "artifact",
          () => this.#parseIngestArtifact(options, artifactId),
          toError,
        )
        .fromResult("chunkMetas", ({ artifact, chunker }) =>
          chunker.chunkWithMeta(artifact.content),
        )
        .fromSync(
          "chunkData",
          ({ artifact, chunkMetas }) =>
            this.#parseIngestChunks(artifact, chunkMetas),
          toError,
        )
        // Persist artifact + chunks atomically. On (workspace_id,
        // content_hash) collision, the existing artifact + chunks are
        // loaded back; we still run the embed + extract phases against
        // the existing chunks because both are idempotent (filter chunks
        // by their per-row status). This is what makes resume work after
        // a worker crash mid-embed or mid-extract.
        .fromAsync("persisted", ({ artifact, chunkData }) =>
          this.#artifactRepo.createWithChunks(artifact, chunkData),
        )
        // Promote staged original bytes (if any) before the slow phases so
        // "view original" works even while embedding is still running.
        .fromAsync("originalWarnings", ({ persisted }) =>
          this.#persistOriginal(persisted.artifact, options.original),
        )
        // Embed + graph extract, with abort short-circuits between phases.
        // Consolidated into one named step so the Railway stays linear.
        .fromAsync("warnings", ({ persisted, embeddingModel }) =>
          this.#runEmbedAndExtract(persisted, embeddingModel, options),
        )
        .select(({ persisted, originalWarnings, warnings }) => ({
          artifact: persisted.artifact,
          warnings: [...originalWarnings, ...warnings],
          resumed: !persisted.isNew,
        }))
    );
  }

  /**
   * Copies staged original bytes to `originals/<artifactId>.<ext>` and
   * records `sourcePath`/`mimeType` on the artifact row (#196). Never Errs:
   * originals are strictly weaker than the ingest itself, so any failure
   * degrades to an `original_persist_failed` warning. A resumed artifact
   * that already has a `sourcePath` is left alone; one from before this
   * feature gets backfilled. Staged-file cleanup honors `cleanupStaged`
   * regardless of outcome (best-effort — the orphan sweep is the backstop).
   */
  #persistOriginal(
    artifact: Artifact,
    original: IngestOriginal | undefined,
  ): ResultAsync<IngestWarning[], Error> {
    if (!original) return okAsync([]);
    const kind = detectOriginalKind(original.mimeType, original.stagedPath);
    return fromSafePromise(
      (async (): Promise<IngestWarning[]> => {
        try {
          if (!kind || artifact.sourcePath) return [];
          const destination = originalPath(artifact.id, kind.ext);
          await mkdir(originalsDir(), { recursive: true });
          // Not Bun.write: on Linux it does not copy the file mode.
          await copyFile(original.stagedPath, destination);
          const recorded = await this.#artifactRepo.setOriginal(
            artifact.id,
            artifact.workspaceId,
            destination,
            kind.mimeType,
          );
          if (isErr(recorded)) throw recorded.error;
          artifact.sourcePath = destination;
          artifact.mimeType = kind.mimeType;
          return [];
        } catch (cause) {
          return [
            {
              code: "original_persist_failed",
              message: `failed to persist original for artifact ${artifact.id}: ${cause instanceof Error ? cause.message : String(cause)}`,
            },
          ];
        } finally {
          if (original.cleanupStaged) {
            await deleteStagedUpload(original.stagedPath);
          }
        }
      })(),
    );
  }

  /**
   * Embed + graph-extract phase. Lives outside the Railway because the
   * abort-check between phases is conditional control flow rather than
   * a linear step. Fires the best-effort onArtifactCreated hook before
   * any expensive work.
   */
  #runEmbedAndExtract(
    persisted: IngestPersistedArtifact,
    embeddingModel: string,
    options: IngestOptions,
  ): ResultAsync<IngestWarning[], Error> {
    const signal = options.signal;
    // Best-effort hook: tell the caller (typically the queue worker)
    // which artifact this run produced. Fired for both new and resumed
    // paths so the job row ends up with `artifact_id` populated, even
    // on idempotent retries. Failure here must not abort the ingest.
    void Promise.resolve()
      .then(() => options.onArtifactCreated?.(persisted.artifact.id))
      .catch(() => {});

    if (options.runContext) {
      options.runContext.artifactId = persisted.artifact.id;
      options.runContext.heartbeat.currentPhase = "embedding";
      options.runContext.heartbeat.totalChunks = persisted.chunks.length;
      options.runContext.heartbeat.completedChunks = persisted.chunks.filter(
        (c) => c.embeddingStatus === "embedded",
      ).length;
      options.runContext.heartbeat.failedChunks = persisted.chunks.filter(
        (c) => c.embeddingStatus === "failed",
      ).length;
    }

    // Phase boundary: if the caller has already aborted (e.g. SSE
    // client disconnected during the artifact write), skip the
    // expensive remaining work. The artifact + chunks are already
    // committed; chunks stay 'pending' so a retry job can finish
    // embedding later.
    if (signal?.aborted) {
      return okAsync<IngestWarning[], Error>([
        {
          code: "aborted",
          message:
            "caller aborted before embedding; chunks stayed 'pending' for retry",
        },
      ]);
    }
    return this.#embedAndPersist(
      persisted.artifact,
      persisted.chunks,
      embeddingModel,
      options,
    ).andThen((embedWarnings) =>
      signal?.aborted
        ? okAsync<IngestWarning[], Error>([
            ...embedWarnings,
            {
              code: "aborted",
              message: "caller aborted before graph extraction",
            },
          ])
        : this.#maybeExtractGraph(
            persisted.artifact.workspaceId,
            persisted.chunks,
            options,
          ).map((graphWarnings) => [...embedWarnings, ...graphWarnings]),
    );
  }

  /**
   * Batched embedding with partial-persist semantics. Chunks go out in
   * `embedBatchSize`-sized groups via `embedBatch` (one POST per group);
   * DB inserts for vectors + chunk-status updates are still propagated as
   * Errors (those are infrastructure-level failures), while a failed
   * batch's inference errors degrade to a single `embedding_partial`
   * warning covering that batch's chunks.
   *
   * Idempotency: chunks already at `embedding_status='embedded'` are
   * filtered out before the LLM call. This lets a worker that crashed
   * mid-embed resume after re-claim without producing duplicate vectors.
   */
  #embedAndPersist(
    artifact: Artifact,
    chunkData: Chunk[],
    embeddingModel: string,
    options: IngestOptions,
  ): ResultAsync<IngestWarning[], Error> {
    const todo = chunkData.filter(
      (chunk) => chunk.embeddingStatus !== "embedded",
    );
    return embedAndPersistPartial({
      inference: this.#inference,
      embeddingRepo: this.#embeddingRepo,
      chunkRepo: this.#chunkRepo,
      workspaceId: artifact.workspaceId,
      chunkData: todo,
      embeddingModel,
      batchSize: this.#embedBatchSize,
      traceId: options.traceId,
      signal: options.signal,
      runContext: options.runContext,
      embeddingProvider:
        options.runContext?.embeddingProvider ??
        this.#settings.inference.provider,
    });
  }

  /**
   * Graph extraction is optional + slow + LLM-dependent. We treat any
   * failure here as a warning rather than fatally rejecting the
   * ingestion: the artifact is already searchable for embedded chunks,
   * and the graph can be backfilled later via the extract-artifact-graph
   * tool. Returning Ok in all paths keeps the outer chain straight-line.
   */
  #maybeExtractGraph(
    workspaceId: string,
    chunkData: Chunk[],
    options: IngestOptions,
  ): ResultAsync<IngestWarning[], Error> {
    const extractionProvider =
      options.extractionProvider ?? this.#extractionProvider;
    const telemetryProvider =
      extractionProvider ?? options.runContext?.extractionProvider;
    const telemetryCtx = ingestionTelemetryContext(
      options.runContext,
      telemetryProvider,
    );
    touchPhaseHeartbeat(
      telemetryCtx,
      "extracting",
      undefined,
      telemetryProvider,
      options.completionModel ?? this.#extractionModel,
    );
    return maybeExtractGraphWarnings(
      this.#resolveExtractionService(extractionProvider),
      this.#chunkRepo,
      workspaceId,
      chunkData,
      {
        extractGraph: options.extractGraph,
        completionModel: options.completionModel ?? this.#extractionModel,
        concurrency: this.#extractionConcurrency,
        telemetryContext: match(
          telemetryCtx,
          (ctx) => ctx,
          () => undefined,
        ),
        traceId: options.traceId,
        signal: options.signal,
      },
    );
  }
  #resolveExtractionService(
    provider: InferenceProviderType | undefined,
  ): Maybe<ExtractionService> {
    if (!provider || provider === this.#settings.inference.completionProvider) {
      return this.#extractionService;
    }

    const settings = {
      ...this.#settings,
      inference: {
        ...this.#settings.inference,
        completionProvider: provider,
      },
    };
    return fromNullable(
      new ExtractionService(settings, {
        chunkRepo: this.#chunkRepo,
        inference: createInferenceProvider(settings),
      }),
    );
  }
}

function buildWebFetcher(settings: Settings): WebFetcher {
  const fetchOptions = {
    allowPrivateAddresses: settings.web.allowPrivateFetch,
    maxBytes: MAX_UPLOAD_BYTES,
  };
  return settings.web.extractorService
    ? new WebExtractorClient({
        baseUrl: settings.web.extractorService.url,
        token: settings.web.extractorService.token,
        ...fetchOptions,
      })
    : new WebFetcherService(fetchOptions);
}
