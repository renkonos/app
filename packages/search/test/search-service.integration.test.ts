import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { isOk } from "@onrails/result";
import {
  ArtifactSchema,
  ChunkSchema,
  EMBEDDING_DIMENSION,
  EmbeddingSchema,
  SettingsSchema,
} from "@renkonos/core";
import { type InferenceProvider, ok, okAsync } from "@renkonos/inference";
import {
  ArtifactRepository,
  ChunkRepository,
  EmbeddingRepository,
} from "@renkonos/storage";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { SearchService } from "../search-service";

const settings = SettingsSchema.parse({});

const mockInference: InferenceProvider = {
  getDefaultEmbeddingModel: () => ok("nomic-embed-text"),
  verifyAvailability: () => okAsync(undefined),
  embed: () => okAsync(new Array(EMBEDDING_DIMENSION).fill(0.2)),
  embedBatch: (texts) =>
    okAsync(texts.map(() => new Array(EMBEDDING_DIMENSION).fill(0.2))),
  complete: () => okAsync("mock response"),
  chat: () => okAsync({ content: "mock response" }),
};

async function seedSearchTestData(
  artifactRepo: ArtifactRepository,
  chunkRepo: ChunkRepository,
  embeddingRepo: EmbeddingRepository,
  workspaceId: string,
): Promise<void> {
  const artifactId = crypto.randomUUID();
  await artifactRepo.create(
    ArtifactSchema.parse({
      id: artifactId,
      workspaceId,
      type: "text",
      title: "Search Test Artifact",
      content: "This is a test artifact content for semantic search.",
      contentHash: "hash-search-1",
    }),
  );

  const chunkId = crypto.randomUUID();
  await chunkRepo.create(
    ChunkSchema.parse({
      id: chunkId,
      workspaceId,
      artifactId,
      content: "This is a test chunk content.",
      index: 0,
    }),
  );

  await embeddingRepo.create(
    EmbeddingSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      chunkId,
      vector: new Array(EMBEDDING_DIMENSION).fill(0.2),
      model: "nomic-embed-text",
    }),
  );

  const webArtifactId = crypto.randomUUID();
  await artifactRepo.create(
    ArtifactSchema.parse({
      id: webArtifactId,
      workspaceId,
      type: "web",
      title: "Search Web Artifact",
      content: "Web content",
      contentHash: "hash-web-1",
    }),
  );

  const webChunkId = crypto.randomUUID();
  await chunkRepo.create(
    ChunkSchema.parse({
      id: webChunkId,
      workspaceId,
      artifactId: webArtifactId,
      content: "Web chunk.",
      index: 0,
    }),
  );

  await embeddingRepo.create(
    EmbeddingSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      chunkId: webChunkId,
      vector: new Array(EMBEDDING_DIMENSION).fill(0.2),
      model: "nomic-embed-text",
    }),
  );

  const lexicalArtifactId = crypto.randomUUID();
  await artifactRepo.create(
    ArtifactSchema.parse({
      id: lexicalArtifactId,
      workspaceId,
      type: "text",
      title: "Lexical Retrieval",
      content: "Sparse terms can still win with lexical ranking.",
      contentHash: "hash-lexical-1",
    }),
  );

  const lexicalChunkId = crypto.randomUUID();
  await chunkRepo.create(
    ChunkSchema.parse({
      id: lexicalChunkId,
      workspaceId,
      artifactId: lexicalArtifactId,
      content: "quokka nebula orchard",
      index: 0,
    }),
  );

  await embeddingRepo.create(
    EmbeddingSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      chunkId: lexicalChunkId,
      // Opposite direction from the mock embedder's constant output
      // (fill(0.2)) — cosine distance is genuinely maximal, not just a
      // smaller scalar multiple of the same direction (which cosine
      // similarity can't distinguish from an exact match). Needed for the
      // "vector-only ignores the lexical doc" isolateArm assertion below to
      // be a real distance comparison rather than a same-direction tie.
      vector: new Array(EMBEDDING_DIMENSION).fill(-0.2),
      model: "nomic-embed-text",
    }),
  );
}

describe("SearchService DB-dependent", () => {
  let workspaceId = "";
  const embeddingRepo = new EmbeddingRepository();
  const chunkRepo = new ChunkRepository();
  const artifactRepo = new ArtifactRepository();

  beforeAll(async () => {
    await setupTestDatabase();
    workspaceId = await createTestWorkspace("search-integration");
    await seedSearchTestData(
      artifactRepo,
      chunkRepo,
      embeddingRepo,
      workspaceId,
    );
  });

  afterAll(teardownTestDatabase);

  test("performs semantic search and hydrates results with context", async () => {
    const searchService = new SearchService(
      embeddingRepo,
      chunkRepo,
      settings,
      { inference: mockInference },
    );

    const result = await searchService.search("test query", workspaceId, {
      limit: 5,
    });

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.length).toBeGreaterThan(0);
      const firstResult = result.value[0];
      expect(firstResult?.chunk.content).toBeDefined();
      expect(firstResult?.artifact.title).toBeDefined();
      expect(typeof firstResult?.distance).toBe("number");
      expect(typeof firstResult?.hybridScore).toBe("number");
    }
  });

  test("filters search results by artifact type", async () => {
    const searchService = new SearchService(
      embeddingRepo,
      chunkRepo,
      settings,
      { inference: mockInference },
    );

    const result = await searchService.search("test query", workspaceId, {
      type: "web",
    });

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.length).toBeGreaterThan(0);
      for (const item of result.value) {
        expect(item.artifact.type).toBe("web");
      }
    }
  });

  test("returns lexical matches through the hybrid path", async () => {
    const searchService = new SearchService(
      embeddingRepo,
      chunkRepo,
      settings,
      { inference: mockInference },
    );

    const result = await searchService.search(
      "quokka nebula orchard",
      workspaceId,
      { limit: 10 },
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.length).toBeGreaterThan(0);
    // Weighted RRF (settings.fusion: vector ~33× lexical) means the lexical-only
    // doc is not guaranteed #1 when the mock embedder ties every other chunk at
    // the query vector — but the lexical branch must still surface it with a score.
    const lexicalHit = result.value.find(
      (r) => r.artifact.title === "Lexical Retrieval",
    );
    expect(lexicalHit).toBeDefined();
    expect(lexicalHit?.lexicalScore).toBeDefined();
    expect(lexicalHit?.hybridScore).toBeGreaterThan(0);
  });

  test("isolateArm runs a single branch in isolation", async () => {
    const searchService = new SearchService(
      embeddingRepo,
      chunkRepo,
      settings,
      { inference: mockInference },
    );

    // Lexical-only: full-text search finds the doc carrying the query tokens.
    const lexical = await searchService.search(
      "quokka nebula orchard",
      workspaceId,
      {
        limit: 10,
        isolateArm: "lexical",
        rerank: false,
      },
    );
    expect(isOk(lexical)).toBe(true);
    if (!isOk(lexical)) return;
    expect(lexical.value.map((r) => r.artifact.title)).toContain(
      "Lexical Retrieval",
    );
    expect(lexical.value.every((r) => r.lexicalScore !== undefined)).toBe(true);

    // Vector-only: ignores text match, so the lexical doc's outlier vector is
    // not ranked first — proving the lexical branch did not contribute.
    const vector = await searchService.search(
      "quokka nebula orchard",
      workspaceId,
      {
        limit: 10,
        isolateArm: "vector",
        rerank: false,
      },
    );
    expect(isOk(vector)).toBe(true);
    if (!isOk(vector)) return;
    expect(vector.value.length).toBeGreaterThan(0);
    expect(vector.value[0]?.artifact.title).not.toBe("Lexical Retrieval");
  });
});
