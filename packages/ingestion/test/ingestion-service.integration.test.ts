import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { EMBEDDING_DIMENSION, isOk, SettingsSchema } from "@renkonos/core";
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
import { IngestionService } from "../ingestion-service";

const settings = SettingsSchema.parse({});

// Manual mock for the provider
const mockInference: InferenceProvider = {
  getDefaultEmbeddingModel: () => ok("nomic-embed-text"),
  verifyAvailability: () => okAsync(undefined),
  embed: () => okAsync(new Array(EMBEDDING_DIMENSION).fill(0.1)),
  embedBatch: (texts) =>
    okAsync(texts.map(() => new Array(EMBEDDING_DIMENSION).fill(0.1))),
  complete: () => okAsync("mock response"),
  chat: () => okAsync({ content: "mock response" }),
};

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

describe("IngestionService Integration", () => {
  test("full ingestion flow from content to indexed embeddings", async () => {
    const artifactRepo = new ArtifactRepository();
    const chunkRepo = new ChunkRepository();
    const embeddingRepo = new EmbeddingRepository();

    const service = new IngestionService(
      artifactRepo,
      chunkRepo,
      embeddingRepo,
      settings,
      { inference: mockInference },
    );

    const workspaceId = await createTestWorkspace("service-test");
    const result = await service.ingest({
      workspaceId,
      title: "Integration Test",
      type: "text",
      content:
        "This is a long piece of content that should be chunked and embedded.",
    });

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      const { artifact, warnings, resumed } = result.value;
      expect(artifact.title).toBe("Integration Test");
      expect(warnings).toEqual([]);
      expect(resumed).toBe(false);

      // Verify chunks exist in DB
      const chunksResult = await chunkRepo.findByArtifactId(
        artifact.id,
        workspaceId,
      );
      expect(isOk(chunksResult)).toBe(true);
      if (isOk(chunksResult)) {
        const chunks = chunksResult.value;
        expect(chunks.length).toBeGreaterThan(0);

        const firstChunk = chunks[0];
        if (firstChunk) {
          expect(firstChunk.metadata.kind).toBe("prose");

          // Verify embeddings exist for the first chunk
          const embeddingsResult = await embeddingRepo.findByChunkId(
            firstChunk.id,
            workspaceId,
          );
          expect(isOk(embeddingsResult)).toBe(true);
          if (isOk(embeddingsResult)) {
            const embeddings = embeddingsResult.value;
            expect(embeddings.length).toBeGreaterThan(0);
            expect(embeddings[0]?.vector).toHaveLength(EMBEDDING_DIMENSION);
          }
        }
      }
    }
  });

  test("partial-persist: failed chunk doesn't drop the successful ones", async () => {
    // Pre-fix: the pipeline used embedBatch + Result.combine. A single
    // chunk that flaked rejected the whole artifact's embeddings, leaving
    // a usable artifact + chunks in the DB but zero vectors. Now the
    // pipeline embeds in `embedBatch` batches — failure granularity is
    // per-batch, so this pins batchSize to 1 (via settings) to keep the
    // per-chunk mixed success/failure coverage: successes get vectors
    // persisted + chunks marked 'embedded'; failures get chunks marked
    // 'failed' with the error stored for retry tooling.
    const batchOfOneSettings = SettingsSchema.parse({
      inference: { embedding: { batchSize: 1 } },
    });
    let call = 0;
    const flakyInference: InferenceProvider = {
      getDefaultEmbeddingModel: () => ok("nomic-embed-text"),
      verifyAvailability: () => okAsync(undefined),
      embed: () =>
        errAsync(
          new Error("unexpected embed() call; pipeline uses embedBatch"),
        ),
      // Every 2nd batch fails. With batchSize 1 (one chunk per batch) and
      // multi-chunk content, we'll see a mix.
      embedBatch: (texts) => {
        call += 1;
        return call % 2 === 0
          ? errAsync(new Error("simulated provider flake"))
          : okAsync(texts.map(() => new Array(EMBEDDING_DIMENSION).fill(0.2)));
      },
      complete: () => okAsync("mock"),
      chat: () => okAsync({ content: "mock" }),
    };

    const artifactRepo = new ArtifactRepository();
    const chunkRepo = new ChunkRepository();
    const embeddingRepo = new EmbeddingRepository();
    const service = new IngestionService(
      artifactRepo,
      chunkRepo,
      embeddingRepo,
      batchOfOneSettings,
      { inference: flakyInference },
    );

    const workspaceId = await createTestWorkspace("partial-persist");
    // Long enough content to produce multiple chunks (TextChunker default
    // chunkSize=1000, overlap=200). 4_000 chars => ~5 chunks.
    const longContent = "Lorem ipsum dolor sit amet. ".repeat(160);
    const result = await service.ingest({
      workspaceId,
      title: "Partial Persist",
      type: "text",
      content: longContent,
    });

    // Pipeline still resolves Ok — the artifact is usable even with
    // partial vectors.
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const { artifact, warnings } = result.value;

    // Partial-failure should surface as an embedding_partial warning.
    const embedWarning = warnings.find((w) => w.code === "embedding_partial");
    expect(embedWarning).toBeDefined();
    if (embedWarning?.code === "embedding_partial") {
      expect(embedWarning.failedChunks).toBeGreaterThan(0);
      expect(embedWarning.totalChunks).toBeGreaterThan(
        embedWarning.failedChunks,
      );
    }

    const chunksResult = await chunkRepo.findByArtifactId(
      artifact.id,
      workspaceId,
    );
    expect(isOk(chunksResult)).toBe(true);
    if (!isOk(chunksResult)) return;
    const chunks = chunksResult.value;
    expect(chunks.length).toBeGreaterThan(1);

    const embedded = chunks.filter((c) => c.embeddingStatus === "embedded");
    const failed = chunks.filter((c) => c.embeddingStatus === "failed");
    const pending = chunks.filter((c) => c.embeddingStatus === "pending");

    expect(embedded.length).toBeGreaterThan(0);
    expect(failed.length).toBeGreaterThan(0);
    expect(pending.length).toBe(0);
    expect(embedded.length + failed.length).toBe(chunks.length);

    // Failed chunks carry the error, embedded ones don't.
    expect(
      failed.every((c) => c.embeddingError === "simulated provider flake"),
    ).toBe(true);
    expect(embedded.every((c) => c.embeddingError === null)).toBe(true);

    // Each chunk got exactly one attempt counted.
    expect(chunks.every((c) => c.embeddingAttempts === 1)).toBe(true);

    // Embedding rows exist only for the successes.
    for (const chunk of embedded) {
      const e = await embeddingRepo.findByChunkId(chunk.id, workspaceId);
      expect(isOk(e)).toBe(true);
      if (isOk(e)) expect(e.value.length).toBe(1);
    }
    for (const chunk of failed) {
      const e = await embeddingRepo.findByChunkId(chunk.id, workspaceId);
      expect(isOk(e)).toBe(true);
      if (isOk(e)) expect(e.value.length).toBe(0);
    }
  });

  test("updateArtifactContent replaces content + chunks in place under the same id", async () => {
    const artifactRepo = new ArtifactRepository();
    const chunkRepo = new ChunkRepository();
    const embeddingRepo = new EmbeddingRepository();
    const entityRepo = new EntityRepository();
    const service = new IngestionService(
      artifactRepo,
      chunkRepo,
      embeddingRepo,
      settings,
      { inference: mockInference, entityRepo },
    );

    const workspaceId = await createTestWorkspace("service-update");
    const created = await service.ingest({
      workspaceId,
      title: "Before",
      type: "text",
      content: "original body text that gets chunked and embedded",
    });
    expect(isOk(created)).toBe(true);
    if (!isOk(created)) return;
    const artifactId = created.value.artifact.id;

    const before = await chunkRepo.findByArtifactId(artifactId, workspaceId);
    const beforeChunkIds = isOk(before) ? before.value.map((c) => c.id) : [];
    expect(beforeChunkIds.length).toBeGreaterThan(0);

    const updated = await service.updateArtifactContent({
      workspaceId,
      artifactId,
      content: "a completely revised body with different words entirely",
    });
    expect(isOk(updated)).toBe(true);
    if (!isOk(updated)) return;
    expect(updated.value.resumed).toBe(false);
    expect(updated.value.artifact.id).toBe(artifactId);
    expect(updated.value.artifact.content).toBe(
      "a completely revised body with different words entirely",
    );

    // Old chunks are gone; new ones exist under the same artifact id.
    const after = await chunkRepo.findByArtifactId(artifactId, workspaceId);
    expect(isOk(after)).toBe(true);
    if (isOk(after)) {
      const afterIds = new Set(after.value.map((c) => c.id));
      expect(after.value.length).toBeGreaterThan(0);
      for (const oldId of beforeChunkIds) {
        expect(afterIds.has(oldId)).toBe(false);
      }
    }
  });

  test("updateArtifactContent with identical content is a resumed no-op", async () => {
    const artifactRepo = new ArtifactRepository();
    const chunkRepo = new ChunkRepository();
    const embeddingRepo = new EmbeddingRepository();
    const entityRepo = new EntityRepository();
    const service = new IngestionService(
      artifactRepo,
      chunkRepo,
      embeddingRepo,
      settings,
      { inference: mockInference, entityRepo },
    );

    const workspaceId = await createTestWorkspace("service-update-noop");
    const content = "unchanged content body";
    const created = await service.ingest({
      workspaceId,
      title: "Same",
      type: "text",
      content,
    });
    expect(isOk(created)).toBe(true);
    if (!isOk(created)) return;

    const result = await service.updateArtifactContent({
      workspaceId,
      artifactId: created.value.artifact.id,
      content,
    });
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value.resumed).toBe(true);
  });
});

describe("IngestionService descriptor updates", () => {
  test("updateArtifactContent applies title/type overrides even when content is unchanged", async () => {
    // Regression: the hash short-circuit used to return the existing row
    // before applying descriptor overrides, so resending the same body with a
    // new title reported success and changed nothing.
    const artifactRepo = new ArtifactRepository();
    const chunkRepo = new ChunkRepository();
    const embeddingRepo = new EmbeddingRepository();
    const entityRepo = new EntityRepository();
    const service = new IngestionService(
      artifactRepo,
      chunkRepo,
      embeddingRepo,
      settings,
      { inference: mockInference, entityRepo },
    );

    const workspaceId = await createTestWorkspace("service-update-retitle");
    const content = "body that is not changing";
    const created = await service.ingest({
      workspaceId,
      title: "Before",
      type: "text",
      content,
    });
    expect(isOk(created)).toBe(true);
    if (!isOk(created)) return;

    const result = await service.updateArtifactContent({
      workspaceId,
      artifactId: created.value.artifact.id,
      content,
      title: "After",
      type: "documentation",
    });

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.resumed).toBe(true);
      expect(result.value.artifact.title).toBe("After");
      expect(result.value.artifact.type).toBe("documentation");
    }

    const persisted = await artifactRepo.findById(
      created.value.artifact.id,
      workspaceId,
    );
    if (isOk(persisted)) {
      expect(persisted.value?.title).toBe("After");
      expect(persisted.value?.type).toBe("documentation");
      expect(persisted.value?.content).toBe(content);
    }
  });
});
