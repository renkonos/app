import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  ArtifactSchema,
  ChunkSchema,
  EMBEDDING_DIMENSION,
  EmbeddingSchema,
  EntitySchema,
  EvidenceSchema,
  RelationSchema,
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

const artifactRepo = new ArtifactRepository();
const chunkRepo = new ChunkRepository();
const embeddingRepo = new EmbeddingRepository();
const entityRepo = new EntityRepository();
const relationRepo = new RelationRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

/**
 * Seeds a chunk evidence-linked to entity "alan", who —WORKS_ON→ "projectx".
 * A query matching "alan" should expand to projectx and surface both in the
 * graph context, plus the relation between them.
 */
async function seedGraphContextCase() {
  const workspaceId = await createTestWorkspace("graph-context");
  const artifactId = crypto.randomUUID();
  await artifactRepo.create(
    ArtifactSchema.parse({
      id: artifactId,
      workspaceId,
      type: "text",
      title: "Context",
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
      content: "alan works on projectx",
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

  const alan = unwrapOk(
    await entityRepo.upsert(
      EntitySchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        name: "alan",
        type: "Person",
      }),
    ),
  );
  const projectx = unwrapOk(
    await entityRepo.upsert(
      EntitySchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        name: "projectx",
        type: "Project",
      }),
    ),
  );
  await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: alan.id,
      toId: projectx.id,
      type: "WORKS_ON",
    }),
  );
  // Evidence anchors the seed entity to a chunk so the graph branch fires.
  await relationRepo.createEvidence(
    EvidenceSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      entityId: alan.id,
      chunkId,
    }),
  );

  return { workspaceId, alanId: alan.id, projectxId: projectx.id };
}

test("searchWithGraphContext returns the expanded entities + relations", async () => {
  const { workspaceId, alanId, projectxId } = await seedGraphContextCase();
  const service = new SearchService(embeddingRepo, chunkRepo, settings, {
    inference: mockInference,
    entityRepo,
    relationRepo,
  });

  const response = unwrapOk(
    await service.searchWithGraphContext("alan", workspaceId),
  );

  expect(response.graphContext).toBeDefined();
  const ctx = response.graphContext;
  if (!ctx) return;

  const ids = new Set(ctx.entities.map((e) => e.id));
  // Seed (alan) expands one hop to projectx; both surface as context.
  expect(ids.has(alanId)).toBe(true);
  expect(ids.has(projectxId)).toBe(true);

  const edge = ctx.relations.find(
    (r) => r.fromId === alanId && r.toId === projectxId,
  );
  expect(edge?.type).toBe("WORKS_ON");
});

test("plain search omits graph context", async () => {
  const { workspaceId } = await seedGraphContextCase();
  const service = new SearchService(embeddingRepo, chunkRepo, settings, {
    inference: mockInference,
    entityRepo,
    relationRepo,
  });

  const results = unwrapOk(await service.search("alan", workspaceId));
  // search() returns the bare result array — no graphContext envelope.
  expect(Array.isArray(results)).toBe(true);
});
