import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  EMBEDDING_DIMENSION,
  EntitySchema,
  isOk,
  unwrapOk,
} from "@renkonos/core";
import { EntityRepository } from "@renkonos/storage";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { ResolutionService } from "../resolution-service";

describe("ResolutionService.suggestMerges (semantic + heuristic)", () => {
  const entityRepo = new EntityRepository();
  const service = new ResolutionService(entityRepo);

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  test("surfaces semantic pair that string heuristics miss", async () => {
    const workspaceId = await createTestWorkspace("resolution-semantic");

    // Two entities whose names share no normalized tokens, plus a third
    // unrelated. Synthetic embeddings: the first two point in the same
    // direction, the third is opposite — so HNSW + cosine groups (a, b).
    const aId = crypto.randomUUID();
    const bId = crypto.randomUUID();
    const cId = crypto.randomUUID();

    const near1 = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
      i === 0 ? 1 : 0,
    );
    const near2 = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
      i === 0 ? 0.99 : 0,
    );
    const far = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
      i === 0 ? -1 : 0,
    );

    for (const [id, name, vec] of [
      [aId, "JFK", near1],
      [bId, "John F Kennedy", near2],
      [cId, "Madonna", far],
    ] as const) {
      await entityRepo.upsert(
        EntitySchema.parse({
          id,
          workspaceId,
          name,
          type: "Person",
          aliases: [],
        }),
      );
      await entityRepo.updateEmbedding(id, workspaceId, vec);
    }

    const result = await service.suggestMerges(workspaceId);
    expect(isOk(result)).toBe(true);
    const suggestions = unwrapOk(result);

    // Should find the JFK ↔ John F Kennedy semantic pair. The unrelated
    // entity must not appear.
    expect(suggestions.length).toBe(1);
    const s = suggestions[0];
    expect(s).toBeDefined();
    expect(new Set([s?.source.id, s?.target.id])).toEqual(new Set([aId, bId]));
    expect(s?.reason).toContain("Semantic similarity");
    expect(s?.confidence).toBeGreaterThan(0.6);
  });

  test("dedupes when both string and semantic fire on the same pair", async () => {
    const workspaceId = await createTestWorkspace("resolution-merge");
    const aId = crypto.randomUUID();
    const bId = crypto.randomUUID();

    // Same normalized name (TLD stripped) → string heuristic fires.
    // Embeddings sit at distance ~0.25 → semantic gives ~0.62.
    // The pair must surface exactly once with the higher-confidence reason.
    const v1 = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
      i === 0 ? 1 : 0,
    );
    const v2 = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
      i === 0 ? 0.86 : i === 1 ? 0.5 : 0,
    );

    for (const [id, name, vec] of [
      [aId, "Anthropic", v1],
      [bId, "anthropic.com", v2],
    ] as const) {
      await entityRepo.upsert(
        EntitySchema.parse({
          id,
          workspaceId,
          name,
          type: "Organization",
          aliases: [],
        }),
      );
      await entityRepo.updateEmbedding(id, workspaceId, vec);
    }

    const result = await service.suggestMerges(workspaceId);
    expect(isOk(result)).toBe(true);
    const suggestions = unwrapOk(result);
    expect(suggestions.length).toBe(1);
    // 0.9 (string name-match) beats ~0.62 (semantic at distance ~0.25).
    expect(suggestions[0]?.reason).toBe("Normalized names match");
  });

  test("entities with no embeddings still produce string-heuristic suggestions", async () => {
    const workspaceId = await createTestWorkspace("resolution-noembed");
    const aId = crypto.randomUUID();
    const bId = crypto.randomUUID();

    for (const [id, name] of [
      [aId, "OpenAI"],
      [bId, "Open-AI"],
    ] as const) {
      await entityRepo.upsert(
        EntitySchema.parse({
          id,
          workspaceId,
          name,
          type: "Organization",
          aliases: [],
        }),
      );
    }

    const result = await service.suggestMerges(workspaceId);
    expect(isOk(result)).toBe(true);
    const suggestions = unwrapOk(result);
    expect(suggestions.length).toBe(1);
    expect(suggestions[0]?.reason).toBe("Normalized names match");
  });
});
