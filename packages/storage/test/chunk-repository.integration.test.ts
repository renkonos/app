import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ArtifactSchema, ChunkSchema, isOk } from "@renkonos/core";
import { getSql } from "../index";
import { ArtifactRepository } from "../repositories/artifact";
import {
  ChunkRepository,
  MAX_EXTRACTION_ATTEMPTS,
} from "../repositories/chunk";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const artifactRepo = new ArtifactRepository();
const chunkRepo = new ChunkRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

/**
 * Regression: the completion marks compute `*_duration_ms` with a raw sql
 * fragment. Interpolating a bound JS Date there serializes via
 * Date.toString() (e.g. "... (New Zealand Standard Time)"), which Postgres
 * cannot parse in timestamp arithmetic — the UPDATE threw. Because the mark
 * was fire-and-forget, the throw was swallowed and the chunk silently stayed
 * 'pending' even though its vector/entities had persisted. These tests fail
 * (Err from the mark) if the bug returns.
 */
describe("ChunkRepository status marks", () => {
  let workspaceId = "";
  let artifactId = "";

  beforeAll(async () => {
    workspaceId = await createTestWorkspace("chunk-marks");
    artifactId = crypto.randomUUID();
    await artifactRepo.create(
      ArtifactSchema.parse({
        id: artifactId,
        workspaceId,
        type: "text",
        title: "Marks",
        content: "content",
        contentHash: "marks-hash",
      }),
    );
  });

  async function seedChunk(index: number): Promise<string> {
    const id = crypto.randomUUID();
    await chunkRepo.create(
      ChunkSchema.parse({ id, workspaceId, artifactId, content: "c", index }),
    );
    return id;
  }

  test("markEmbedded flips status and records a duration without throwing", async () => {
    const chunkId = await seedChunk(0);

    const started = await chunkRepo.markEmbeddingStarted(chunkId, workspaceId, {
      provider: "ollama",
      model: "embeddinggemma:300m",
    });
    expect(isOk(started)).toBe(true);

    const marked = await chunkRepo.markEmbedded([chunkId], workspaceId, {
      provider: "ollama",
      model: "embeddinggemma:300m",
    });
    expect(isOk(marked)).toBe(true);

    const chunk = await chunkRepo.findById(chunkId, workspaceId);
    expect(isOk(chunk)).toBe(true);
    if (isOk(chunk)) expect(chunk.value?.embeddingStatus).toBe("embedded");

    const sql = getSql();
    const [row] = await sql`
      SELECT embedding_duration_ms AS d FROM chunks WHERE id = ${chunkId}
    `;
    expect(Number(row?.d)).toBeGreaterThanOrEqual(0);
  });

  test("markExtracted flips status and records a duration without throwing", async () => {
    const chunkId = await seedChunk(1);

    const started = await chunkRepo.markExtractionStarted(
      chunkId,
      workspaceId,
      {
        provider: "ollama",
        model: "qwen3:4b",
      },
    );
    expect(isOk(started)).toBe(true);

    const marked = await chunkRepo.markExtracted([chunkId], workspaceId, {
      provider: "ollama",
      model: "qwen3:4b",
    });
    expect(isOk(marked)).toBe(true);

    const chunk = await chunkRepo.findById(chunkId, workspaceId);
    expect(isOk(chunk)).toBe(true);
    if (isOk(chunk)) expect(chunk.value?.extractionStatus).toBe("extracted");

    const sql = getSql();
    const [row] = await sql`
      SELECT extraction_duration_ms AS d FROM chunks WHERE id = ${chunkId}
    `;
    expect(Number(row?.d)).toBeGreaterThanOrEqual(0);
  });

  test("flips to needs_review after MAX_EXTRACTION_ATTEMPTS failures", async () => {
    const chunkId = await seedChunk(2);

    // The first MAX-1 failures stay retriable.
    for (let i = 0; i < MAX_EXTRACTION_ATTEMPTS - 1; i++) {
      const r = await chunkRepo.markExtractionFailed(
        [chunkId],
        "model failed to emit",
        workspaceId,
      );
      expect(isOk(r)).toBe(true);
    }
    const failed = await chunkRepo.findById(chunkId, workspaceId);
    if (isOk(failed)) expect(failed.value?.extractionStatus).toBe("failed");

    // The final failure flips it to terminal needs_review.
    expect(
      isOk(
        await chunkRepo.markExtractionFailed([chunkId], "again", workspaceId),
      ),
    ).toBe(true);
    const terminal = await chunkRepo.findById(chunkId, workspaceId);
    if (isOk(terminal)) {
      expect(terminal.value?.extractionStatus).toBe("needs_review");
    }

    // The progress aggregate surfaces it as its own bucket.
    const counts = await chunkRepo.countProgressByArtifactId(
      artifactId,
      workspaceId,
    );
    expect(isOk(counts)).toBe(true);
    if (isOk(counts)) {
      expect(counts.value.chunksExtractionNeedsReview).toBeGreaterThanOrEqual(
        1,
      );
    }
  });
});

/**
 * M4.2: search hydration used to be two round trips per candidate
 * (findById chunk, then findById artifact). `findManyWithArtifact` joins
 * both in one query — these tests pin the guarantees callers rely on:
 * workspace scoping, and that `artifacts.content` never comes back over
 * the wire (it can be MBs and search hydration doesn't read it).
 */
describe("ChunkRepository.findManyWithArtifact", () => {
  let workspaceId = "";
  let otherWorkspaceId = "";
  let artifactId = "";
  const chunkIds: string[] = [];
  let otherWorkspaceChunkId = "";

  beforeAll(async () => {
    workspaceId = await createTestWorkspace("chunk-join");
    otherWorkspaceId = await createTestWorkspace("chunk-join-other");
    artifactId = crypto.randomUUID();
    await artifactRepo.create(
      ArtifactSchema.parse({
        id: artifactId,
        workspaceId,
        type: "text",
        title: "Join Fixture",
        content: "x".repeat(1000),
        contentHash: "join-hash",
      }),
    );

    for (let i = 0; i < 3; i++) {
      const id = crypto.randomUUID();
      await chunkRepo.create(
        ChunkSchema.parse({
          id,
          workspaceId,
          artifactId,
          content: `chunk ${i}`,
          index: i,
        }),
      );
      chunkIds.push(id);
    }

    const otherArtifactId = crypto.randomUUID();
    await artifactRepo.create(
      ArtifactSchema.parse({
        id: otherArtifactId,
        workspaceId: otherWorkspaceId,
        type: "text",
        title: "Other Workspace",
        content: "other",
        contentHash: "other-hash",
      }),
    );
    otherWorkspaceChunkId = crypto.randomUUID();
    await chunkRepo.create(
      ChunkSchema.parse({
        id: otherWorkspaceChunkId,
        workspaceId: otherWorkspaceId,
        artifactId: otherArtifactId,
        content: "other chunk",
        index: 0,
      }),
    );
  });

  test("returns [] without querying for an empty id list", async () => {
    const result = await chunkRepo.findManyWithArtifact([], workspaceId);
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toEqual([]);
  });

  test("joins chunk + artifact summary, excluding artifact content", async () => {
    const result = await chunkRepo.findManyWithArtifact(chunkIds, workspaceId);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;

    expect(result.value).toHaveLength(chunkIds.length);
    const byChunkId = new Map(result.value.map((row) => [row.chunk.id, row]));
    for (const id of chunkIds) {
      const row = byChunkId.get(id);
      expect(row).toBeDefined();
      expect(row?.artifact.id).toBe(artifactId);
      expect(row?.artifact.title).toBe("Join Fixture");
      expect(Object.hasOwn(row?.artifact ?? {}, "content")).toBe(false);
    }
  });

  test("is workspace-scoped: a chunk id from another workspace is dropped", async () => {
    const result = await chunkRepo.findManyWithArtifact(
      [...chunkIds, otherWorkspaceChunkId],
      workspaceId,
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const ids = result.value.map((row) => row.chunk.id);
    expect(ids).toHaveLength(chunkIds.length);
    expect(ids).not.toContain(otherWorkspaceChunkId);
  });
});

describe("ChunkRepository chunk-range reads (#205)", () => {
  let workspaceId = "";
  let artifactId = "";

  beforeAll(async () => {
    workspaceId = await createTestWorkspace("chunk-range");
    artifactId = crypto.randomUUID();
    await artifactRepo.create(
      ArtifactSchema.parse({
        id: artifactId,
        workspaceId,
        type: "text",
        title: "Ranged",
        content: "content",
        contentHash: "range-hash",
      }),
    );
    for (const index of [0, 1, 2, 3, 4]) {
      await chunkRepo.create(
        ChunkSchema.parse({
          id: crypto.randomUUID(),
          workspaceId,
          artifactId,
          content: `chunk-${index}`,
          index,
        }),
      );
    }
  });

  test("findByArtifactIdRange returns the inclusive slice in index order", async () => {
    const result = await chunkRepo.findByArtifactIdRange(
      artifactId,
      workspaceId,
      1,
      3,
    );
    if (!isOk(result)) throw result.error;
    expect(result.value.map((c) => c.index)).toEqual([1, 2, 3]);
    expect(result.value.map((c) => c.content)).toEqual([
      "chunk-1",
      "chunk-2",
      "chunk-3",
    ]);
  });

  test("countByArtifactId reports the artifact's total, scoped to workspace", async () => {
    const count = await chunkRepo.countByArtifactId(artifactId, workspaceId);
    if (!isOk(count)) throw count.error;
    expect(count.value).toBe(5);

    const missing = await chunkRepo.countByArtifactId(
      crypto.randomUUID(),
      workspaceId,
    );
    if (!isOk(missing)) throw missing.error;
    expect(missing.value).toBe(0);
  });
});
