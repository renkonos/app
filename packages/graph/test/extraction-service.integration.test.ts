import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  ArtifactSchema,
  ChunkSchema,
  isErr,
  isOk,
  SettingsSchema,
} from "@renkonos/core";
import { type InferenceProvider, ok, okAsync } from "@renkonos/inference";
import {
  ArtifactRepository,
  ChunkRepository,
  EntityRepository,
  RelationRepository,
} from "@renkonos/storage";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { ExtractionService } from "../extraction-service";

describe("ExtractionService", () => {
  const settings = SettingsSchema.parse({});
  const entityRepo = new EntityRepository();
  const relationRepo = new RelationRepository();
  const artifactRepo = new ArtifactRepository();
  const chunkRepo = new ChunkRepository();

  const mockExtractionResult = {
    entities: [
      { name: "Alice", type: "Person", metadata: {} },
      { name: "RenkonOS", type: "Project", metadata: {} },
    ],
    relations: [
      { fromName: "Alice", toName: "RenkonOS", type: "WORKS_ON", metadata: {} },
    ],
  };

  const mockInference: InferenceProvider = {
    getDefaultEmbeddingModel: () => ok("nomic-embed-text"),
    verifyAvailability: () => okAsync(undefined),
    embed: () => okAsync([]),
    embedBatch: () => okAsync([]),
    complete: () => okAsync(""),
    chat: () =>
      okAsync({
        content: JSON.stringify(mockExtractionResult),
      }),
  };

  let workspaceId = "";
  const artifactId = crypto.randomUUID();
  const chunkId = crypto.randomUUID();

  beforeAll(async () => {
    await setupTestDatabase();
    workspaceId = await createTestWorkspace("extraction-test");

    // Seed Artifact & Chunk for Foreign Key constraints
    await artifactRepo.create(
      ArtifactSchema.parse({
        id: artifactId,
        workspaceId,
        type: "text",
        title: "Seed",
        content: "Alice works on RenkonOS",
        contentHash: "hash1",
      }),
    );

    await chunkRepo.create(
      ChunkSchema.parse({
        id: chunkId,
        workspaceId,
        artifactId,
        content: "Alice works on RenkonOS",
        index: 0,
      }),
    );
  });

  test("extracts and persists graph data using schema-mode content", async () => {
    const service = new ExtractionService(settings, {
      inference: mockInference,
    });

    const result = await service.extract(
      "Alice works on RenkonOS",
      workspaceId,
      chunkId,
    );

    expect(isOk(result)).toBe(true);

    // Verify Entity persistence
    const aliceResult = await entityRepo.findByName("Alice", workspaceId);
    expect(isOk(aliceResult)).toBe(true);
    if (isOk(aliceResult)) {
      expect(aliceResult.value?.name).toBe("Alice");
      expect(aliceResult.value?.type).toBe("Person");
    }

    // Verify Relation persistence
    const projectResult = await entityRepo.findByName("RenkonOS", workspaceId);
    if (
      isOk(aliceResult) &&
      isOk(projectResult) &&
      aliceResult.value &&
      projectResult.value
    ) {
      const relations = await relationRepo.findBetween(
        aliceResult.value.id,
        projectResult.value.id,
        workspaceId,
      );
      expect(isOk(relations)).toBe(true);
      if (isOk(relations) && relations.value[0]) {
        expect(relations.value[0].type).toBe("works_on");
      }
    }
  });

  test("rejects malformed extraction tool output", async () => {
    const malformedInference: InferenceProvider = {
      ...mockInference,
      chat: () =>
        okAsync({
          content: JSON.stringify({
            entities: [{ name: "Alice" }],
            relations: [{ fromName: "Alice", toName: "RenkonOS" }],
          }),
        }),
    };
    const service = new ExtractionService(settings, {
      inference: malformedInference,
    });

    const result = await service.extract(
      "Alice works on RenkonOS",
      workspaceId,
      chunkId,
    );

    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.message).toContain(
        "Model failed to emit extraction result",
      );
    }
  });

  afterAll(teardownTestDatabase);
});
