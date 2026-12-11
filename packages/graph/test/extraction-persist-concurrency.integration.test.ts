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

const inference: InferenceProvider = {
  getDefaultEmbeddingModel: () => ok("nomic-embed-text"),
  verifyAvailability: () => okAsync(undefined),
  embed: () => okAsync([]),
  embedBatch: () => okAsync([]),
  complete: () => okAsync(""),
  chat: () => okAsync({ content: "{}" }),
};

const ENTITY_NAMES = Array.from({ length: 12 }, (_, i) => `Shared Entity ${i}`);
const CONCURRENCY = 12;

/** Deterministic per-chunk rotation, so every chunk lists the same shared
 * entities in a different order — the shape that produced opposing lock
 * orders (and 40P01 deadlocks) under batch-ingestion fan-out in issue #200. */
const rotated = <T>(items: T[], by: number): T[] => [
  ...items.slice(by % items.length),
  ...items.slice(0, by % items.length),
];

const dataForChunk = (i: number): ExtractionResult => {
  const names = rotated(ENTITY_NAMES, i);
  return {
    entities: names.map((name) => ({
      name,
      type: "Concept" as const,
      metadata: {},
    })),
    relations: names.slice(0, -1).map((name, j) => ({
      fromName: name,
      toName: names[j + 1] as string,
      type: "RELATES_TO",
      metadata: {},
    })),
  };
};

describe("persistExtractedData: concurrent chunks sharing entities", () => {
  const artifactRepo = new ArtifactRepository();
  const chunkRepo = new ChunkRepository();

  let workspaceId = "";
  const artifactId = crypto.randomUUID();

  beforeAll(async () => {
    await setupTestDatabase();
    workspaceId = await createTestWorkspace("extraction-concurrency-test");
    await artifactRepo.create(
      ArtifactSchema.parse({
        id: artifactId,
        workspaceId,
        type: "text",
        title: "Seed",
        content: "concurrency fixture",
        contentHash: "hash-concurrency",
      }),
    );
  });

  afterAll(teardownTestDatabase);

  test("parallel persists with rotated entity order all succeed", async () => {
    const chunkIds = await Promise.all(
      Array.from({ length: CONCURRENCY }, async (_, index) => {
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
      }),
    );

    const results = await Promise.all(
      chunkIds.map((chunkId, i) =>
        persistExtractedData(dataForChunk(i), workspaceId, chunkId, inference),
      ),
    );
    expect(results.every(isOk)).toBe(true);

    // Shared names must converge on one row each, never partial batches.
    const rows = (await getSql().unsafe(
      "SELECT count(*)::int AS c FROM entities WHERE workspace_id = $1",
      [workspaceId],
    )) as unknown as { c: number }[];
    expect(rows[0]?.c).toBe(ENTITY_NAMES.length);

    // Every chunk landed its full evidence set (entities + relations).
    const evidenceRows = (await getSql().unsafe(
      "SELECT count(*)::int AS c FROM evidence WHERE workspace_id = $1",
      [workspaceId],
    )) as unknown as { c: number }[];
    expect(evidenceRows[0]?.c).toBe(
      CONCURRENCY * (ENTITY_NAMES.length + ENTITY_NAMES.length - 1),
    );
  });
});
