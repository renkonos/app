import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ok, okAsync } from "@onrails/result";
import { ArtifactSchema, ChunkSchema, isOk } from "@renkonos/core";
import type { InferenceProvider } from "@renkonos/inference";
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
import { persistExtractedData } from "../extraction-persist";
import { parseExtractionResultValue } from "../extraction-types";

const inference: InferenceProvider = {
  getDefaultEmbeddingModel: () => ok("nomic-embed-text"),
  verifyAvailability: () => okAsync(undefined),
  embed: () => okAsync([]),
  embedBatch: () => okAsync([]),
  complete: () => okAsync(""),
  chat: () => okAsync({ content: "{}" }),
};

// M2.5: a relation with no model-supplied confidence, or an invalid one,
// persists at 0.7 (moderately confident, not silently trusted at 1.0).
describe("persistExtractedData: confidence defaulting", () => {
  const entityRepo = new EntityRepository();
  const relationRepo = new RelationRepository();
  const artifactRepo = new ArtifactRepository();
  const chunkRepo = new ChunkRepository();

  let workspaceId = "";
  const artifactId = crypto.randomUUID();

  beforeAll(async () => {
    await setupTestDatabase();
    workspaceId = await createTestWorkspace("extraction-confidence-test");
    await artifactRepo.create(
      ArtifactSchema.parse({
        id: artifactId,
        workspaceId,
        type: "text",
        title: "Seed",
        content: "Ada worked with Grace",
        contentHash: "hash-confidence",
      }),
    );
  });

  afterAll(teardownTestDatabase);

  test("missing confidence in raw extraction JSON persists as 0.7", async () => {
    const chunkId = crypto.randomUUID();
    await chunkRepo.create(
      ChunkSchema.parse({
        id: chunkId,
        workspaceId,
        artifactId,
        content: "Ada worked with Grace",
        index: 0,
      }),
    );

    const raw = {
      entities: [
        { name: "Ada", type: "Person" },
        { name: "Grace", type: "Person" },
      ],
      relations: [{ fromName: "Ada", toName: "Grace", type: "WORKED_WITH" }],
    };
    const data = parseExtractionResultValue(raw);
    expect(data).not.toBeNull();
    if (!data) return;

    const result = await persistExtractedData(
      data,
      workspaceId,
      chunkId,
      inference,
    );
    expect(isOk(result)).toBe(true);

    const from = await entityRepo.findByName("Ada", workspaceId);
    const to = await entityRepo.findByName("Grace", workspaceId);
    if (isOk(from) && isOk(to) && from.value && to.value) {
      const relations = await relationRepo.findBetween(
        from.value.id,
        to.value.id,
        workspaceId,
      );
      if (isOk(relations)) {
        const rel = relations.value.find((r) => r.type === "worked_with");
        expect(rel?.confidence).toBe(0.7);
      } else {
        throw relations.error;
      }
    } else {
      throw new Error("expected both entities to resolve");
    }
  });

  test("invalid confidence (out of range or wrong type) persists as 0.7", async () => {
    const chunkId = crypto.randomUUID();
    await chunkRepo.create(
      ChunkSchema.parse({
        id: chunkId,
        workspaceId,
        artifactId,
        content: "Ada worked with Grace, badly scored",
        index: 1,
      }),
    );

    const raw = {
      entities: [
        { name: "Ada", type: "Person" },
        { name: "Grace", type: "Person" },
      ],
      relations: [
        {
          fromName: "Ada",
          toName: "Grace",
          type: "COLLABORATED_WITH",
          confidence: "high",
        },
        {
          fromName: "Ada",
          toName: "Grace",
          type: "COAUTHORED_WITH",
          confidence: 3,
        },
      ],
    };
    const data = parseExtractionResultValue(raw);
    expect(data).not.toBeNull();
    if (!data) return;
    // Both invalid confidences are dropped, not fatal to the parse.
    expect(data.relations.every((r) => r.confidence === undefined)).toBe(true);

    const result = await persistExtractedData(
      data,
      workspaceId,
      chunkId,
      inference,
    );
    expect(isOk(result)).toBe(true);

    const from = await entityRepo.findByName("Ada", workspaceId);
    const to = await entityRepo.findByName("Grace", workspaceId);
    if (isOk(from) && isOk(to) && from.value && to.value) {
      const relations = await relationRepo.findBetween(
        from.value.id,
        to.value.id,
        workspaceId,
      );
      if (isOk(relations)) {
        const collaborated = relations.value.find(
          (r) => r.type === "collaborated_with",
        );
        const coauthored = relations.value.find(
          (r) => r.type === "coauthored_with",
        );
        expect(collaborated?.confidence).toBe(0.7);
        expect(coauthored?.confidence).toBe(0.7);
      } else {
        throw relations.error;
      }
    } else {
      throw new Error("expected both entities to resolve");
    }
  });
});
