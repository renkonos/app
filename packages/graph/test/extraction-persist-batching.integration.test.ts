import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ok, okAsync } from "@onrails/result";
import { ArtifactSchema, ChunkSchema, isOk } from "@renkonos/core";
import type { InferenceProvider } from "@renkonos/inference";
import { ArtifactRepository, ChunkRepository, getSql } from "@renkonos/storage";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { persistExtractedData } from "../extraction-persist";
import type { ExtractionResult } from "../extraction-types";

// Embedding is post-commit + best-effort; the fake returns empty vectors so the
// update no-ops without touching the statement count inside the transaction.
const inference: InferenceProvider = {
  getDefaultEmbeddingModel: () => ok("nomic-embed-text"),
  verifyAvailability: () => okAsync(undefined),
  embed: () => okAsync([]),
  embedBatch: () => okAsync([]),
  complete: () => okAsync(""),
  chat: () => okAsync({ content: "{}" }),
};

/**
 * Counts SQL statements drizzle issues inside its next transaction by wrapping
 * the shared Bun.sql client's `begin` and the per-tx client's `unsafe` (every
 * statement — raw execute and query-builder alike — goes through `unsafe`).
 * BEGIN/COMMIT are handled by Bun below the callback, so they aren't counted.
 */
async function countTxStatements<T>(
  run: () => PromiseLike<T>,
): Promise<number> {
  // biome-ignore lint/suspicious/noExplicitAny: driver-internal wrapping.
  const client = getSql() as any;
  const origBegin = client.begin.bind(client);
  let count = 0;
  // biome-ignore lint/suspicious/noExplicitAny: driver-internal wrapping.
  client.begin = (fn: (tx: any) => Promise<unknown>) =>
    // biome-ignore lint/suspicious/noExplicitAny: driver-internal wrapping.
    origBegin(async (txClient: any) => {
      const origUnsafe = txClient.unsafe.bind(txClient);
      // biome-ignore lint/suspicious/noExplicitAny: driver-internal wrapping.
      txClient.unsafe = (...args: any[]) => {
        count += 1;
        return origUnsafe(...args);
      };
      return fn(txClient);
    });
  try {
    await run();
  } finally {
    client.begin = origBegin;
  }
  return count;
}

const countRows = async (
  table: string,
  workspaceId: string,
): Promise<number> => {
  const rows = (await getSql().unsafe(
    `SELECT count(*)::int AS c FROM ${table} WHERE workspace_id = $1`,
    [workspaceId],
  )) as unknown as { c: number }[];
  return rows[0]?.c ?? 0;
};

const countChunkEvidence = async (chunkId: string): Promise<number> => {
  const rows = (await getSql().unsafe(
    "SELECT count(*)::int AS c FROM evidence WHERE chunk_id = $1",
    [chunkId],
  )) as unknown as { c: number }[];
  return rows[0]?.c ?? 0;
};

describe("persistExtractedData: batched persist", () => {
  const artifactRepo = new ArtifactRepository();
  const chunkRepo = new ChunkRepository();

  let workspaceId = "";
  const artifactId = crypto.randomUUID();

  // 20 entities, 15 relations, all endpoints resolvable, no duplicate keys.
  const data: ExtractionResult = {
    entities: Array.from({ length: 20 }, (_, i) => ({
      name: `Entity ${i}`,
      type: "Concept",
      metadata: {},
    })),
    relations: Array.from({ length: 15 }, (_, i) => ({
      fromName: `Entity ${i}`,
      toName: `Entity ${i + 1}`,
      type: `REL_${i}`,
      metadata: {},
    })),
  };

  beforeAll(async () => {
    await setupTestDatabase();
    workspaceId = await createTestWorkspace("extraction-batching-test");
    await artifactRepo.create(
      ArtifactSchema.parse({
        id: artifactId,
        workspaceId,
        type: "text",
        title: "Seed",
        content: "batching fixture",
        contentHash: "hash-batching",
      }),
    );
  });

  afterAll(teardownTestDatabase);

  const seedChunk = async (index: number): Promise<string> => {
    const chunkId = crypto.randomUUID();
    await chunkRepo.create(
      ChunkSchema.parse({
        id: chunkId,
        workspaceId,
        artifactId,
        content: `chunk ${index}`,
        index,
      }),
    );
    return chunkId;
  };

  test("20 entities + 15 relations persist in <= 6 statements", async () => {
    const chunkId = await seedChunk(0);
    const statements = await countTxStatements(() =>
      persistExtractedData(data, workspaceId, chunkId, inference),
    );
    // entity upsert, entity-evidence, relation upsert, relation-evidence.
    expect(statements).toBeLessThanOrEqual(6);
    expect(statements).toBeGreaterThan(0);
  });

  test("re-running the same chunk yields identical row counts", async () => {
    const chunkId = await seedChunk(1);

    const first = await persistExtractedData(
      data,
      workspaceId,
      chunkId,
      inference,
    );
    expect(isOk(first)).toBe(true);
    const after1 = {
      entities: await countRows("entities", workspaceId),
      relations: await countRows("relations", workspaceId),
      evidence: await countChunkEvidence(chunkId),
    };

    const second = await persistExtractedData(
      data,
      workspaceId,
      chunkId,
      inference,
    );
    expect(isOk(second)).toBe(true);
    const after2 = {
      entities: await countRows("entities", workspaceId),
      relations: await countRows("relations", workspaceId),
      evidence: await countChunkEvidence(chunkId),
    };

    expect(after2).toEqual(after1);
    expect(after1.entities).toBe(20);
    expect(after1.relations).toBe(15);
    // 20 entity-evidence + 15 relation-evidence rows for this chunk.
    expect(after1.evidence).toBe(35);
  });
});
