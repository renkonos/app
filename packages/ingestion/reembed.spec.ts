import { describe, expect, test } from "bun:test";
import { okAsync } from "@onrails/result";
import type { Chunk } from "@renkonos/core";
import type { InferenceProvider } from "@renkonos/inference";
import type {
  ChunkRepository,
  EmbeddingRepository,
  EntityRepository,
} from "@renkonos/storage";
import { reembedCorpus } from "./reembed";

const WS = "ws-1";

type ReembedQuery = { targetModel?: string; limit: number; afterId?: string };

const makeChunks = (n: number): Chunk[] =>
  Array.from(
    { length: n },
    (_, i) => ({ id: `c${i}`, content: `chunk ${i}`, index: i }) as Chunk,
  );

/**
 * In-memory fakes modeling the one bit of DB state the drain loop depends on:
 * which chunks already have a target-model embedding. `embedded` shrinks the
 * findForReembed/countForReembed result set exactly as the real NOT EXISTS query
 * would once a chunk gains its target-model row.
 */
function makeDeps(chunks: Chunk[], embedded: Set<string>) {
  const remaining = (targetModel?: string) =>
    chunks.filter((c) => (targetModel ? !embedded.has(c.id) : true));

  const chunkRepo = {
    findForReembed: (_ws: string, opts: ReembedQuery) =>
      okAsync(
        remaining(opts.targetModel)
          .filter((c) => (opts.afterId ? c.id > opts.afterId : true))
          .slice(0, opts.limit),
      ),
    countForReembed: (_ws: string, targetModel?: string) =>
      okAsync(remaining(targetModel).length),
  } as unknown as ChunkRepository;

  const embeddingRepo = {} as unknown as EmbeddingRepository;

  const entityRepo = {
    listForWorkspace: (_ws: string) => okAsync([]),
  } as unknown as EntityRepository;

  return {
    chunkRepo,
    embeddingRepo,
    entityRepo,
    inference: {} as unknown as InferenceProvider,
    embeddingModel: "target-model",
  };
}

describe("reembedCorpus", () => {
  test("drains every stale chunk in batches and counts them", async () => {
    const chunks = makeChunks(5);
    const embedded = new Set<string>();
    const deps = makeDeps(chunks, embedded);

    const summary = await reembedCorpus(
      {
        ...deps,
        // simulate a successful embed: mark the batch at the target model
        embedBatch: async (batch) => {
          for (const c of batch) embedded.add(c.id);
          return true;
        },
      },
      { workspaceIds: [WS], batchSize: 2 },
    );

    expect(summary.chunksReembedded).toBe(5);
    expect(summary.chunkFailures).toBe(0);
    expect(embedded.size).toBe(5);
  });

  test("poison guard stops when a batch makes no progress", async () => {
    const chunks = makeChunks(3);
    const embedded = new Set<string>();
    const deps = makeDeps(chunks, embedded);

    // embed that never marks anything → same batch returns forever
    const summary = await reembedCorpus(
      { ...deps, embedBatch: async () => true },
      { workspaceIds: [WS], batchSize: 2 },
    );

    // terminates (this test returning proves no infinite loop) with all stuck
    expect(summary.chunksReembedded).toBe(0);
    expect(summary.chunkFailures).toBe(3);
  });

  test("force re-embeds all chunks batch by batch (no upfront clear)", async () => {
    const chunks = makeChunks(4);
    const embedded = new Set(chunks.map((c) => c.id)); // all already embedded
    const deps = makeDeps(chunks, embedded);

    const summary = await reembedCorpus(
      {
        ...deps,
        embedBatch: async (batch) => {
          for (const c of batch) embedded.add(c.id);
          return true;
        },
      },
      // batchSize < total exercises the force path's id-cursor pagination
      { workspaceIds: [WS], force: true, batchSize: 2 },
    );

    expect(summary.chunksReembedded).toBe(4);
    expect(summary.chunkFailures).toBe(0);
  });
});
