import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  ArtifactSchema,
  ChunkSchema,
  EMBEDDING_DIMENSION,
  EmbeddingSchema,
  isOk,
} from "@renkonos/core";
import { ArtifactRepository } from "../repositories/artifact";
import { ChunkRepository } from "../repositories/chunk";
import { EmbeddingRepository } from "../repositories/embedding";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const artifactRepo = new ArtifactRepository();
const chunkRepo = new ChunkRepository();
const embeddingRepo = new EmbeddingRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

describe("Ingestion Persistence", () => {
  let workspaceId = "";
  let otherWorkspaceId = "";

  beforeAll(async () => {
    workspaceId = await createTestWorkspace("test-ingestion");
    otherWorkspaceId = await createTestWorkspace("other-profile");
  });

  test("can persist artifact with chunks and embeddings", async () => {
    const artifactId = crypto.randomUUID();
    const artifact = ArtifactSchema.parse({
      id: artifactId,
      workspaceId,
      type: "text",
      title: "Persistence Test",
      content: "Full content",
      contentHash: "h1",
    });

    const chunk1Id = crypto.randomUUID();
    const chunk1 = ChunkSchema.parse({
      id: chunk1Id,
      workspaceId,
      artifactId,
      content: "chunk 1",
      index: 0,
    });

    const embedding1 = EmbeddingSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      chunkId: chunk1Id,
      vector: new Array(EMBEDDING_DIMENSION).fill(0.1),
      model: "test-model",
    });

    // Persist
    await artifactRepo.create(artifact);
    await chunkRepo.create(chunk1);
    await embeddingRepo.create(embedding1);

    // Verify
    const foundChunks = await chunkRepo.findByArtifactId(
      artifactId,
      workspaceId,
    );
    expect(isOk(foundChunks)).toBe(true);
    if (isOk(foundChunks)) {
      const chunksList = foundChunks.value;
      expect(chunksList).toHaveLength(1);
      expect(chunksList[0]?.content).toBe("chunk 1");
    }

    const foundEmbeddings = await embeddingRepo.findByChunkId(
      chunk1Id,
      workspaceId,
    );
    expect(isOk(foundEmbeddings)).toBe(true);
    if (isOk(foundEmbeddings)) {
      const embeddingsList = foundEmbeddings.value;
      expect(embeddingsList).toHaveLength(1);
      expect(embeddingsList[0]?.model).toBe("test-model");
    }
  });

  test("similarity search returns results scoped to profile", async () => {
    const vector = new Array(EMBEDDING_DIMENSION).fill(0.1);

    const results = await embeddingRepo.searchSimilar(
      vector,
      workspaceId,
      "test-model",
      1,
    );
    expect(isOk(results)).toBe(true);
    if (isOk(results)) {
      expect(results.value.length).toBeGreaterThan(0);
    }

    const otherResults = await embeddingRepo.searchSimilar(
      vector,
      otherWorkspaceId,
      "test-model",
      1,
    );
    expect(isOk(otherResults)).toBe(true);
    if (isOk(otherResults)) {
      expect(otherResults.value).toHaveLength(0);
    }
  });
});
