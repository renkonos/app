import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  ArtifactSchema,
  ChunkSchema,
  EMBEDDING_DIMENSION,
  EmbeddingSchema,
  EntitySchema,
  EvidenceSchema,
  SettingsSchema,
  unwrapOk,
} from "@renkonos/core";
import { type InferenceProvider, ok, okAsync } from "@renkonos/inference";
import {
  ArtifactRepository,
  ChunkRepository,
  EmbeddingRepository,
  EntityRepository,
  RelationRepository,
} from "@renkonos/storage";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { SearchService } from "../search-service";

const settings = SettingsSchema.parse({
  fusion: {
    rrfK: 60,
    vectorWeight: 1,
    lexicalWeight: 1,
    graphWeight: 1,
    graphResonance: false,
  },
});

/** Query vector for semantic entity seeding (distinct from chunk vectors). */
const queryVec = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
  i === 0 ? 1 : 0,
);
const entityVec = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
  i === 0 ? 0.98 : 0.02,
);
const chunkVec = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
  i === 1 ? 1 : 0,
);

const mockInference: InferenceProvider = {
  getDefaultEmbeddingModel: () => ok("nomic-embed-text"),
  verifyAvailability: () => okAsync(undefined),
  embed: () => okAsync(queryVec),
  embedBatch: (texts) => okAsync(texts.map(() => queryVec)),
  complete: () => okAsync("mock response"),
  chat: () => okAsync({ content: "mock response" }),
};

const artifactRepo = new ArtifactRepository();
const chunkRepo = new ChunkRepository();
const embeddingRepo = new EmbeddingRepository();
const entityRepo = new EntityRepository();
const relationRepo = new RelationRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

/**
 * Entity "Kubernetes" is semantically near the query embedding but none of the
 * query tokens substring-match its name ("k8s platform ops" vs "Kubernetes").
 * The graph branch should still seed via embedding similarity (#109).
 */
async function seedSemanticGraphCase() {
  const workspaceId = await createTestWorkspace("semantic-graph-seed");
  const artifactId = crypto.randomUUID();
  await artifactRepo.create(
    ArtifactSchema.parse({
      id: artifactId,
      workspaceId,
      type: "text",
      title: "Orchestration",
      content: "seed",
      contentHash: `hash-${crypto.randomUUID()}`,
    }),
  );

  const chunkId = crypto.randomUUID();
  await chunkRepo.create(
    ChunkSchema.parse({
      id: chunkId,
      workspaceId,
      artifactId,
      content: "Kubernetes schedules workloads across nodes.",
      index: 0,
    }),
  );
  await embeddingRepo.create(
    EmbeddingSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      chunkId,
      vector: chunkVec,
      model: "nomic-embed-text",
    }),
  );

  const k8s = unwrapOk(
    await entityRepo.upsert(
      EntitySchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        name: "Kubernetes",
        type: "Tool",
      }),
    ),
  );
  await entityRepo.updateEmbedding(k8s.id, workspaceId, entityVec);
  await relationRepo.createEvidence(
    EvidenceSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      entityId: k8s.id,
      chunkId,
    }),
  );

  return { workspaceId, chunkId, entityId: k8s.id };
}

test("graph branch seeds entities by embedding when LIKE finds nothing", async () => {
  const { workspaceId, chunkId } = await seedSemanticGraphCase();
  const service = new SearchService(embeddingRepo, chunkRepo, settings, {
    inference: mockInference,
    entityRepo,
    relationRepo,
  });

  const results = unwrapOk(
    await service.search("k8s platform ops", workspaceId, {
      isolateArm: "graph",
      limit: 5,
    }),
  );

  expect(results.map((r) => r.chunk.id)).toContain(chunkId);
  expect(results[0]?.graphScore).toBeGreaterThan(0);
});

test("LIKE and semantic seeds union without duplicate expansion", async () => {
  const { workspaceId, chunkId, entityId } = await seedSemanticGraphCase();
  const service = new SearchService(embeddingRepo, chunkRepo, settings, {
    inference: mockInference,
    entityRepo,
    relationRepo,
  });

  // "kubernetes" matches LIKE; embedding should not change the outcome.
  const results = unwrapOk(
    await service.search("kubernetes cluster", workspaceId, {
      isolateArm: "graph",
      limit: 5,
    }),
  );

  expect(results.map((r) => r.chunk.id)).toContain(chunkId);
  const ctx = unwrapOk(
    await service.searchWithGraphContext("kubernetes cluster", workspaceId),
  );
  expect(ctx.graphContext?.entities.some((e) => e.id === entityId)).toBe(true);
});
