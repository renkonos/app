import { isErr } from "@onrails/result";
import type { Chunk } from "@renkonos/core";
import { embedEntitiesBestEffort } from "@renkonos/graph";
import type { InferenceProvider } from "@renkonos/inference";
import type {
  ChunkRepository,
  EmbeddingRepository,
  EntityRepository,
} from "@renkonos/storage";
import { embedAndPersistPartial } from "./embed-partial";

/** Embeds+persists one chunk batch; returns whether it embedded cleanly. */
export type ReembedEmbedFn = (
  chunks: Chunk[],
  workspaceId: string,
) => Promise<boolean>;

export type ReembedDeps = {
  chunkRepo: ChunkRepository;
  embeddingRepo: EmbeddingRepository;
  entityRepo: EntityRepository;
  inference: InferenceProvider;
  embeddingModel: string;
  embeddingProvider?: string;
  /** Unit-test seam: overrides embedBatch. Defaults to `embedAndPersistPartial`. */
  embedBatch?: ReembedEmbedFn;
};

export type ReembedOptions = {
  workspaceIds: string[];
  /** Re-embed every chunk, even those already at the target model. */
  force?: boolean;
  batchSize?: number;
  signal?: AbortSignal;
  log?: (msg: string) => void;
};

export type ReembedSummary = {
  workspaces: number;
  chunksReembedded: number;
  /** Chunks left needing the target model after the run (embed kept failing). */
  chunkFailures: number;
  entitiesReembedded: number;
};

const DEFAULT_BATCH_SIZE = 128;

/**
 * Re-embed a corpus from its stored chunk text — the #163 backfill that makes
 * an embedding-model swap (including a dimension change, after
 * `db:retype-vectors`) a one-command operation instead of a re-ingest.
 *
 * Per workspace, it loops `findForReembed` (chunks lacking a target-model
 * embedding) → re-embed via the shared `embedAndPersistPartial`, which
 * replaces each batch's vectors atomically (insert new + delete stale in one
 * tx) — a failed batch leaves its old vectors intact and searchable. A chunk
 * leaves the work set once it has a target-model row, so the loop drains at
 * a fixed offset 0 (no pagination drift); `force` scans every chunk instead,
 * advancing by id cursor. Entities are re-embedded best-effort afterward.
 *
 * Idempotent/resumable: re-running only touches chunks not yet at the target
 * model (unless `force`, which re-embeds everything batch by batch).
 */
export async function reembedCorpus(
  deps: ReembedDeps,
  options: ReembedOptions,
): Promise<ReembedSummary> {
  const log = options.log ?? (() => {});
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  const { embeddingModel } = deps;
  const summary: ReembedSummary = {
    workspaces: 0,
    chunksReembedded: 0,
    chunkFailures: 0,
    entitiesReembedded: 0,
  };

  for (const workspaceId of options.workspaceIds) {
    if (options.signal?.aborted) break;
    summary.workspaces += 1;
    log(`workspace ${workspaceId}: re-embedding with ${embeddingModel}`);

    // force counts every chunk (its work set ignores the target model)
    const before = await deps.chunkRepo
      .countForReembed(workspaceId, options.force ? undefined : embeddingModel)
      .unwrapOr(0);

    await drainChunks(
      deps,
      workspaceId,
      batchSize,
      options.force ?? false,
      options.signal,
      log,
    );

    const after = await deps.chunkRepo
      .countForReembed(workspaceId, embeddingModel)
      .unwrapOr(0);
    summary.chunksReembedded += Math.max(0, before - after);
    summary.chunkFailures += after;
    if (after > 0) log(`  ${after} chunk(s) still unembedded (embed failures)`);

    summary.entitiesReembedded += await reembedEntities(deps, workspaceId, log);
  }

  return summary;
}

async function drainChunks(
  deps: ReembedDeps,
  workspaceId: string,
  batchSize: number,
  force: boolean,
  signal: AbortSignal | undefined,
  log: (msg: string) => void,
): Promise<void> {
  let prevKey = "";
  let afterId: string | undefined;
  while (!signal?.aborted) {
    const batchResult = await deps.chunkRepo.findForReembed(workspaceId, {
      // force ignores the target model (re-embed everything) and must page
      // by id cursor — that work set never shrinks as chunks embed.
      targetModel: force ? undefined : deps.embeddingModel,
      limit: batchSize,
      afterId,
    });
    if (isErr(batchResult)) {
      log(`  fetch failed: ${batchResult.error.message}`);
      return;
    }
    const batch = batchResult.value;
    if (batch.length === 0) return;

    // ponytail: poison-batch guard. If the same chunk ids come back twice, the
    // embed call keeps failing on them — stop rather than spin forever.
    const key = batch.map((c) => c.id).join(",");
    if (key === prevKey) return;
    prevKey = key;
    if (force) afterId = batch[batch.length - 1]?.id;

    const embed = deps.embedBatch ?? defaultEmbedBatch(deps, signal, log);
    const ok = await embed(batch, workspaceId);
    if (!ok) return;
  }
}

const defaultEmbedBatch =
  (
    deps: ReembedDeps,
    signal: AbortSignal | undefined,
    log: (msg: string) => void,
  ) =>
  async (batch: Chunk[], workspaceId: string): Promise<boolean> => {
    const result = await embedAndPersistPartial({
      inference: deps.inference,
      embeddingRepo: deps.embeddingRepo,
      chunkRepo: deps.chunkRepo,
      workspaceId,
      chunkData: batch.map((c) => ({
        id: c.id,
        content: c.content,
        index: c.index,
      })),
      embeddingModel: deps.embeddingModel,
      embeddingProvider: deps.embeddingProvider,
      signal,
      // atomic per-batch replace: insert new vectors + delete stale in one
      // tx, so a failed batch never strands chunks vectorless
      persistEmbeddings: (batch) =>
        deps.embeddingRepo.replaceByChunkIds(batch, workspaceId),
    });
    if (isErr(result)) {
      log(`  embed batch failed: ${result.error.message}`);
      return false;
    }
    return true;
  };

/**
 * Re-embed all entities in a workspace (best-effort, bounded concurrency).
 * ponytail: re-embeds every entity each run rather than filtering to stale
 * ones — fine at current scale; add an embeddingModel filter if entity counts
 * grow large.
 */
async function reembedEntities(
  deps: ReembedDeps,
  workspaceId: string,
  log: (msg: string) => void,
): Promise<number> {
  const entitiesResult = await deps.entityRepo.listForWorkspace(workspaceId);
  if (isErr(entitiesResult)) {
    log(`  entity list failed: ${entitiesResult.error.message}`);
    return 0;
  }
  const targets = entitiesResult.value.map((e) => ({
    id: e.id,
    name: e.name,
    type: e.type,
  }));
  if (targets.length === 0) return 0;
  await embedEntitiesBestEffort(deps.inference, workspaceId, targets);
  return targets.length;
}
