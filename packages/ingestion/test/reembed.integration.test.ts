import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  ArtifactSchema,
  ChunkSchema,
  EMBEDDING_DIMENSION,
  EmbeddingSchema,
  isOk,
} from "@renkonos/core";
import {
  errAsync,
  type InferenceProvider,
  ok,
  okAsync,
} from "@renkonos/inference";
import {
  ArtifactRepository,
  ChunkRepository,
  EmbeddingRepository,
  EntityRepository,
} from "@renkonos/storage";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { reembedCorpus } from "../reembed";

const OLD_MODEL = "old-model";
const NEW_MODEL = "new-model";
const OLD_VALUE = 0.5;
const NEW_VALUE = 0.9;

let artifactRepo: ArtifactRepository;
let chunkRepo: ChunkRepository;
let embeddingRepo: EmbeddingRepository;
let entityRepo: EntityRepository;

beforeAll(async () => {
  await setupTestDatabase();
  artifactRepo = new ArtifactRepository();
  chunkRepo = new ChunkRepository();
  embeddingRepo = new EmbeddingRepository();
  entityRepo = new EntityRepository();
});
afterAll(teardownTestDatabase);

/**
 * Fixed uuids so batch order (asc chunk id) is deterministic; `seed`
 * disambiguates across tests (chunk ids are a global PK).
 */
const chunkId = (seed: number, i: number) =>
  `${seed}0000000-0000-4000-8000-00000000000${i}`;

/** Artifact + 4 chunks, each seeded with one `model` vector. */
async function seedCorpus(workspaceName: string, seed: number, model: string) {
  const workspaceId = await createTestWorkspace(workspaceName);
  const artifact = ArtifactSchema.parse({
    id: crypto.randomUUID(),
    workspaceId,
    type: "text",
    title: "Reembed fixture",
    content: "body",
    contentHash: `hash-${workspaceName}`,
  });
  const chunks = [1, 2, 3, 4].map((i) =>
    ChunkSchema.parse({
      id: chunkId(seed, i),
      workspaceId,
      artifactId: artifact.id,
      content: `chunk ${i}`,
      index: i - 1,
      metadata: {},
      embeddingStatus: "embedded",
    }),
  );
  const created = await artifactRepo.createWithChunks(artifact, chunks);
  expect(isOk(created)).toBe(true);
  const seeded = await embeddingRepo.createMany(
    chunks.map((c) =>
      EmbeddingSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        chunkId: c.id,
        vector: new Array(EMBEDDING_DIMENSION).fill(OLD_VALUE),
        model,
      }),
    ),
  );
  expect(isOk(seeded)).toBe(true);
  return { workspaceId, chunkIds: chunks.map((c) => c.id) };
}

/**
 * Embeds succeed for the first `okCalls` chunks, then fail. M3.2 moved
 * embedAndPersistPartial from per-chunk `embed()` to per-batch
 * `embedBatch()`; a batch either succeeds wholesale or fails wholesale, so
 * this budget-checks whole batches against the cumulative count already
 * embedded (tests below size their outer `batchSize` so the boundary lands
 * cleanly on a batch edge).
 */
function flakyInference(okCalls: number): InferenceProvider {
  let embedded = 0;
  return {
    getDefaultEmbeddingModel: () => ok(NEW_MODEL),
    verifyAvailability: () => okAsync(undefined),
    embed: () =>
      errAsync(new Error("unexpected embed() call; reembed uses embedBatch")),
    embedBatch: (texts) => {
      if (embedded >= okCalls) {
        return errAsync(new Error("simulated embed failure"));
      }
      embedded += texts.length;
      return okAsync(
        texts.map(() => new Array(EMBEDDING_DIMENSION).fill(NEW_VALUE)),
      );
    },
    complete: () => okAsync("mock"),
    chat: () => okAsync({ content: "mock" }),
  };
}

const vectorsFor = async (chunkId: string, workspaceId: string) => {
  const rows = await embeddingRepo.findByChunkId(chunkId, workspaceId);
  expect(isOk(rows)).toBe(true);
  return isOk(rows) ? rows.value : [];
};

describe("reembedCorpus vector integrity", () => {
  test("embed failure on batch 2 keeps batch 2's OLD vectors; batch 1 has new ones", async () => {
    const { workspaceId, chunkIds } = await seedCorpus(
      "reembed-batch2-fail",
      1,
      OLD_MODEL,
    );
    // batchSize 2 → batch 1 = chunks 1-2 (one embedBatch call, succeeds),
    // batch 2 = chunks 3-4 (one embedBatch call, fails wholesale)
    const summary = await reembedCorpus(
      {
        chunkRepo,
        embeddingRepo,
        entityRepo,
        inference: flakyInference(2),
        embeddingModel: NEW_MODEL,
      },
      { workspaceIds: [workspaceId], batchSize: 2 },
    );

    expect(summary.chunksReembedded).toBe(2);
    expect(summary.chunkFailures).toBe(2);

    for (const id of chunkIds.slice(0, 2)) {
      const rows = await vectorsFor(id, workspaceId);
      expect(rows.length).toBe(1);
      expect(rows[0]?.model).toBe(NEW_MODEL);
      expect(rows[0]?.vector[0]).toBeCloseTo(NEW_VALUE);
    }
    // the failed batch retains its original vectors — not zero rows
    for (const id of chunkIds.slice(2)) {
      const rows = await vectorsFor(id, workspaceId);
      expect(rows.length).toBe(1);
      expect(rows[0]?.model).toBe(OLD_MODEL);
      expect(rows[0]?.vector[0]).toBeCloseTo(OLD_VALUE);
    }
  });

  test("force run with immediate embed failure leaves all original vectors intact", async () => {
    // vectors already at the target model — force is the only way to touch them
    const { workspaceId, chunkIds } = await seedCorpus(
      "reembed-force-fail",
      2,
      NEW_MODEL,
    );
    await reembedCorpus(
      {
        chunkRepo,
        embeddingRepo,
        entityRepo,
        inference: flakyInference(0),
        embeddingModel: NEW_MODEL,
      },
      { workspaceIds: [workspaceId], force: true, batchSize: 2 },
    );

    for (const id of chunkIds) {
      const rows = await vectorsFor(id, workspaceId);
      expect(rows.length).toBe(1);
      expect(rows[0]?.model).toBe(NEW_MODEL);
      expect(rows[0]?.vector[0]).toBeCloseTo(OLD_VALUE);
    }
  });

  test("force success replaces vectors without duplicates", async () => {
    const { workspaceId, chunkIds } = await seedCorpus(
      "reembed-force-ok",
      3,
      NEW_MODEL,
    );
    const summary = await reembedCorpus(
      {
        chunkRepo,
        embeddingRepo,
        entityRepo,
        inference: flakyInference(Number.POSITIVE_INFINITY),
        embeddingModel: NEW_MODEL,
      },
      { workspaceIds: [workspaceId], force: true, batchSize: 2 },
    );

    expect(summary.chunksReembedded).toBe(4);
    for (const id of chunkIds) {
      const rows = await vectorsFor(id, workspaceId);
      expect(rows.length).toBe(1);
      expect(rows[0]?.model).toBe(NEW_MODEL);
      expect(rows[0]?.vector[0]).toBeCloseTo(NEW_VALUE);
    }
  });
});
