import { describe, expect, test } from "bun:test";
import { errAsync, isOk, ok, okAsync } from "@onrails/result";
import {
  EMBEDDING_DIMENSION,
  type Embedding,
  type InferenceTelemetry,
  type StartInferenceEvent,
} from "@renkonos/core";
import type { EmbeddingOptions, InferenceProvider } from "@renkonos/inference";
import type { ChunkRepository, EmbeddingRepository } from "@renkonos/storage";
import { embedAndPersistPartial } from "./embed-partial";

/**
 * M3.2: the pipeline now embeds in `embedBatch` batches instead of one
 * `embed()` call per chunk. These tests drive `embedAndPersistPartial`
 * directly against in-memory fakes — no DB, no real provider — covering
 * the batch call/persist counts, batch-granular failure isolation, and
 * that the M1.2 `persistEmbeddings` seam still collects across every
 * batch and fires exactly once.
 */

type ChunkLike = { id: string; content: string; index?: number };

const WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";

// EmbeddingSchema requires real UUIDs for workspaceId/chunkId.
const uuidFor = (n: number) =>
  `00000000-0000-4000-9000-${n.toString().padStart(12, "0")}`;

const makeChunks = (n: number): ChunkLike[] =>
  Array.from({ length: n }, (_, i) => ({
    id: uuidFor(i),
    content: `content ${i}`,
    index: i,
  }));

const vector = () => new Array(EMBEDDING_DIMENSION).fill(0.1);

type EmbedBatchCall = { texts: string[]; options?: EmbeddingOptions };

/** Fails the batches whose call index (1-based) is in `failOnCalls`. */
function makeInference(failOnCalls: number[] = []): {
  provider: InferenceProvider;
  calls: EmbedBatchCall[];
} {
  const calls: EmbedBatchCall[] = [];
  let callCount = 0;
  const provider: InferenceProvider = {
    getDefaultEmbeddingModel: () => ok("test-model"),
    verifyAvailability: () => okAsync(undefined),
    embed: () => errAsync(new Error("unexpected embed() call")),
    embedBatch: (texts, options) => {
      callCount += 1;
      calls.push({ texts, options });
      return failOnCalls.includes(callCount)
        ? errAsync(new Error(`simulated failure on batch ${callCount}`))
        : okAsync(texts.map(() => vector()));
    },
    complete: () => okAsync("mock"),
    chat: () => okAsync({ content: "mock" }),
  };
  return { provider, calls };
}

type ChunkStatus = "pending" | "embedded" | "failed";

/** In-memory chunk-status tracker; models the one bit of DB state the tests assert on. */
function makeChunkRepo() {
  const status = new Map<string, ChunkStatus>();
  const errors = new Map<string, string>();
  const repo = {
    markEmbeddingStarted: () => okAsync<void, Error>(undefined),
    markEmbedded: (chunkIds: string[]) => {
      for (const id of chunkIds) status.set(id, "embedded");
      return okAsync<void, Error>(undefined);
    },
    markEmbeddingFailed: (chunkIds: string[], message: string) => {
      for (const id of chunkIds) {
        status.set(id, "failed");
        errors.set(id, message);
      }
      return okAsync<void, Error>(undefined);
    },
  } as unknown as ChunkRepository;
  return { repo, status, errors };
}

type EmbeddingRepoState = { createManyCalls: Embedding[][] };

function makeEmbeddingRepo(): {
  repo: EmbeddingRepository;
  state: EmbeddingRepoState;
} {
  const state: EmbeddingRepoState = { createManyCalls: [] };
  const repo = {
    createMany: (batch: Embedding[]) => {
      state.createManyCalls.push(batch);
      return okAsync<void, Error>(undefined);
    },
  } as unknown as EmbeddingRepository;
  return { repo, state };
}

describe("embedAndPersistPartial batching (M3.2)", () => {
  test("100 chunks, batch size 32 → exactly 4 embedBatch calls and 4 persist calls", async () => {
    const chunks = makeChunks(100);
    const { provider, calls } = makeInference();
    const { repo: chunkRepo } = makeChunkRepo();
    const { repo: embeddingRepo, state } = makeEmbeddingRepo();

    const result = await embedAndPersistPartial({
      inference: provider,
      embeddingRepo,
      chunkRepo,
      workspaceId: WORKSPACE_ID,
      chunkData: chunks,
      embeddingModel: "test-model",
      batchSize: 32,
      concurrency: 1, // deterministic call order for the size assertions below
    });

    expect(isOk(result)).toBe(true);
    expect(calls).toHaveLength(4);
    expect(calls.map((c) => c.texts.length)).toEqual([32, 32, 32, 4]);
    expect(state.createManyCalls).toHaveLength(4);
    expect(state.createManyCalls.map((b) => b.length)).toEqual([32, 32, 32, 4]);
  });

  test("batch 2 failing → exactly its 32 chunks failed, remaining 68 embedded; retry re-embeds only the 32", async () => {
    const chunks = makeChunks(100);
    const { provider, calls } = makeInference([2]);
    const { repo: chunkRepo, status } = makeChunkRepo();
    const { repo: embeddingRepo, state } = makeEmbeddingRepo();

    const result = await embedAndPersistPartial({
      inference: provider,
      embeddingRepo,
      chunkRepo,
      workspaceId: WORKSPACE_ID,
      chunkData: chunks,
      embeddingModel: "test-model",
      batchSize: 32,
      concurrency: 1,
    });

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      const warning = result.value.find((w) => w.code === "embedding_partial");
      expect(warning?.code).toBe("embedding_partial");
      if (warning?.code === "embedding_partial") {
        expect(warning.failedChunks).toBe(32);
        expect(warning.totalChunks).toBe(100);
      }
    }

    const failedIds = chunks
      .filter((c) => status.get(c.id) === "failed")
      .map((c) => c.id);
    const embeddedIds = chunks
      .filter((c) => status.get(c.id) === "embedded")
      .map((c) => c.id);
    expect(failedIds).toHaveLength(32);
    expect(embeddedIds).toHaveLength(68);
    // batch 2 is chunks[32,64) — the exact 32 that failed
    expect(failedIds).toEqual(chunks.slice(32, 64).map((c) => c.id));

    // Other batches unaffected: 3 embedBatch calls succeeded, only 1 failed
    expect(calls).toHaveLength(4);
    expect(state.createManyCalls).toHaveLength(3);

    // Retry: caller filters to just the failed chunks (mirrors
    // IngestionService's embeddingStatus !== 'embedded' filter) and
    // re-embeds — only the 32 go out, in a single batch.
    const retryChunks = chunks.filter((c) => failedIds.includes(c.id));
    const { provider: retryProvider, calls: retryCalls } = makeInference();
    const retryResult = await embedAndPersistPartial({
      inference: retryProvider,
      embeddingRepo,
      chunkRepo,
      workspaceId: WORKSPACE_ID,
      chunkData: retryChunks,
      embeddingModel: "test-model",
      batchSize: 32,
    });

    expect(isOk(retryResult)).toBe(true);
    expect(retryCalls).toHaveLength(1);
    expect(retryCalls[0]?.texts).toHaveLength(32);
    const allEmbedded = chunks.every((c) => status.get(c.id) === "embedded");
    expect(allEmbedded).toBe(true);
  });

  test("persistEmbeddings seam collects vectors across every batch and fires exactly once", async () => {
    const chunks = makeChunks(70); // 3 batches at size 32: 32, 32, 6
    const { provider } = makeInference();
    const { repo: chunkRepo } = makeChunkRepo();
    const persistCalls: Embedding[][] = [];

    const result = await embedAndPersistPartial({
      inference: provider,
      embeddingRepo: {} as unknown as EmbeddingRepository, // unused: collect seam bypasses createMany
      chunkRepo,
      workspaceId: WORKSPACE_ID,
      chunkData: chunks,
      embeddingModel: "test-model",
      batchSize: 32,
      persistEmbeddings: (batch) => {
        persistCalls.push(batch);
        return okAsync<void, Error>(undefined);
      },
    });

    expect(isOk(result)).toBe(true);
    expect(persistCalls).toHaveLength(1);
    expect(persistCalls[0]).toHaveLength(70);
  });

  test("telemetry fires exactly one start/succeed pair per batch, not per chunk", async () => {
    const chunks = makeChunks(10);
    const { provider } = makeInference();
    const { repo: chunkRepo } = makeChunkRepo();
    const { repo: embeddingRepo } = makeEmbeddingRepo();
    let starts = 0;
    let succeeds = 0;
    const telemetry: InferenceTelemetry = {
      start: (input: StartInferenceEvent) => {
        starts += 1;
        return Promise.resolve({
          eventId: `evt-${starts}`,
          startedAt: new Date(),
          input,
        });
      },
      succeed: () => {
        succeeds += 1;
        return Promise.resolve(undefined);
      },
      fail: () => Promise.resolve(undefined),
    };

    const result = await embedAndPersistPartial({
      inference: provider,
      embeddingRepo,
      chunkRepo,
      workspaceId: WORKSPACE_ID,
      chunkData: chunks,
      embeddingModel: "test-model",
      batchSize: 4, // 3 batches: 4, 4, 2
      runContext: {
        jobId: "job-1",
        artifactId: "artifact-1",
        telemetry,
        heartbeat: {},
      },
    });

    expect(isOk(result)).toBe(true);
    expect(starts).toBe(3);
    expect(succeeds).toBe(3);
  });
});
