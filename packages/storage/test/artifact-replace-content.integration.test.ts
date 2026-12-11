import { afterAll, beforeAll, expect, test } from "bun:test";
import { ArtifactSchema, ChunkSchema, isErr, isOk } from "@renkonos/core";
import { ArtifactRepository, ChunkRepository } from "../index";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

let artifactRepo: ArtifactRepository;
let chunkRepo: ChunkRepository;

beforeAll(async () => {
  await setupTestDatabase();
  artifactRepo = new ArtifactRepository();
  chunkRepo = new ChunkRepository();
});
afterAll(teardownTestDatabase);

const makeArtifact = (workspaceId: string, hash: string, content: string) =>
  ArtifactSchema.parse({
    id: crypto.randomUUID(),
    workspaceId,
    type: "text",
    title: "Original",
    content,
    contentHash: hash,
  });

const makeChunk = (
  workspaceId: string,
  artifactId: string,
  index: number,
  content: string,
  id = crypto.randomUUID(),
) =>
  ChunkSchema.parse({
    id,
    workspaceId,
    artifactId,
    content,
    index,
    metadata: {},
  });

test("replaceContentWithChunks swaps content + chunks under the same id", async () => {
  const workspaceId = await createTestWorkspace("replace-happy");
  const artifact = makeArtifact(workspaceId, "hash-v1", "v1 body");
  expect(
    isOk(
      await artifactRepo.createWithChunks(artifact, [
        makeChunk(workspaceId, artifact.id, 0, "v1 chunk"),
      ]),
    ),
  ).toBe(true);

  const newChunks = [
    makeChunk(workspaceId, artifact.id, 0, "v2 chunk a"),
    makeChunk(workspaceId, artifact.id, 1, "v2 chunk b"),
  ];
  const replaced = await artifactRepo.replaceContentWithChunks(
    artifact.id,
    workspaceId,
    { content: "v2 body", contentHash: "hash-v2", title: "Revised" },
    newChunks,
  );
  expect(isOk(replaced)).toBe(true);
  if (isOk(replaced)) {
    expect(replaced.value.artifact.contentHash).toBe("hash-v2");
    expect(replaced.value.artifact.title).toBe("Revised");
    expect(replaced.value.chunks.length).toBe(2);
  }

  const after = await chunkRepo.findByArtifactId(artifact.id, workspaceId);
  if (isOk(after)) {
    expect(after.value.map((c) => c.content).sort()).toEqual([
      "v2 chunk a",
      "v2 chunk b",
    ]);
  }
});

test("replaceContentWithChunks rolls back when the chunk insert fails: OLD hash + OLD chunks survive", async () => {
  const workspaceId = await createTestWorkspace("replace-rollback");

  // Target artifact we will attempt to revise.
  const target = makeArtifact(workspaceId, "hash-old", "old body");
  const oldChunk = makeChunk(workspaceId, target.id, 0, "old chunk");
  expect(isOk(await artifactRepo.createWithChunks(target, [oldChunk]))).toBe(
    true,
  );

  // A second artifact owns a chunk whose id we will collide with, forcing the
  // insert to throw a PK violation AFTER the artifact row has been updated
  // inside the transaction.
  const other = makeArtifact(workspaceId, "hash-other", "other body");
  const collidingId = crypto.randomUUID();
  expect(
    isOk(
      await artifactRepo.createWithChunks(other, [
        makeChunk(workspaceId, other.id, 0, "other chunk", collidingId),
      ]),
    ),
  ).toBe(true);

  const result = await artifactRepo.replaceContentWithChunks(
    target.id,
    workspaceId,
    { content: "new body", contentHash: "hash-new" },
    [makeChunk(workspaceId, target.id, 0, "new chunk", collidingId)],
  );
  expect(isErr(result)).toBe(true);

  // Transaction rolled back: content + hash unchanged.
  const found = await artifactRepo.findById(target.id, workspaceId);
  if (isOk(found)) {
    expect(found.value?.contentHash).toBe("hash-old");
    expect(found.value?.content).toBe("old body");
  }

  // Old chunks still present, no partial new-chunk write.
  const chunksAfter = await chunkRepo.findByArtifactId(target.id, workspaceId);
  if (isOk(chunksAfter)) {
    expect(chunksAfter.value.length).toBe(1);
    expect(chunksAfter.value[0]?.content).toBe("old chunk");
  }
});

test("retry after a rolled-back replace re-chunks (no hash-match no-op with zero chunks)", async () => {
  const workspaceId = await createTestWorkspace("replace-retry");

  const target = makeArtifact(workspaceId, "hash-old", "old body");
  expect(
    isOk(
      await artifactRepo.createWithChunks(target, [
        makeChunk(workspaceId, target.id, 0, "old chunk"),
      ]),
    ),
  ).toBe(true);

  const other = makeArtifact(workspaceId, "hash-other", "other body");
  const collidingId = crypto.randomUUID();
  expect(
    isOk(
      await artifactRepo.createWithChunks(other, [
        makeChunk(workspaceId, other.id, 0, "other chunk", collidingId),
      ]),
    ),
  ).toBe(true);

  // First attempt fails on the colliding chunk id → rolled back.
  const failed = await artifactRepo.replaceContentWithChunks(
    target.id,
    workspaceId,
    { content: "new body", contentHash: "hash-new" },
    [makeChunk(workspaceId, target.id, 0, "new chunk", collidingId)],
  );
  expect(isErr(failed)).toBe(true);

  // Because the rollback kept the OLD hash, an ingest-layer retry would NOT
  // hit its `existing.contentHash === newHash` short-circuit — it must still
  // re-chunk. Simulate that retry with fresh chunk ids.
  const stillOld = await artifactRepo.findById(target.id, workspaceId);
  if (isOk(stillOld)) {
    expect(stillOld.value?.contentHash).toBe("hash-old");
    // Precondition for the ingest re-chunk path: hash has NOT advanced.
    expect(stillOld.value?.contentHash).not.toBe("hash-new");
  }

  const retried = await artifactRepo.replaceContentWithChunks(
    target.id,
    workspaceId,
    { content: "new body", contentHash: "hash-new" },
    [
      makeChunk(workspaceId, target.id, 0, "new chunk a"),
      makeChunk(workspaceId, target.id, 1, "new chunk b"),
    ],
  );
  expect(isOk(retried)).toBe(true);
  if (isOk(retried)) {
    expect(retried.value.artifact.contentHash).toBe("hash-new");
    expect(retried.value.chunks.length).toBe(2);
  }

  const chunksAfter = await chunkRepo.findByArtifactId(target.id, workspaceId);
  if (isOk(chunksAfter)) {
    expect(chunksAfter.value.length).toBe(2);
  }
});
