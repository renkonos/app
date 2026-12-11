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
import type { ExtractionResult } from "../extraction-types";

// Bypasses inference: persistExtractedData only calls it for the post-commit
// embed pass, which best-effort no-ops here (empty vector, embed step is
// outside the assertions below).
const inference: InferenceProvider = {
  getDefaultEmbeddingModel: () => ok("nomic-embed-text"),
  verifyAvailability: () => okAsync(undefined),
  embed: () => okAsync([]),
  embedBatch: () => okAsync([]),
  complete: () => okAsync(""),
  chat: () => okAsync({ content: "{}" }),
};

describe("persistExtractedData: entity name canonicalization", () => {
  const entityRepo = new EntityRepository();
  const relationRepo = new RelationRepository();
  const artifactRepo = new ArtifactRepository();
  const chunkRepo = new ChunkRepository();

  let workspaceId = "";
  const artifactId = crypto.randomUUID();
  const chunkId = crypto.randomUUID();

  beforeAll(async () => {
    await setupTestDatabase();
    workspaceId = await createTestWorkspace("entity-name-canon-test");

    await artifactRepo.create(
      ArtifactSchema.parse({
        id: artifactId,
        workspaceId,
        type: "text",
        title: "Seed",
        content: "Anthropic  Inc is a subsidiary of Anthropic",
        contentHash: "hash1",
      }),
    );
    await chunkRepo.create(
      ChunkSchema.parse({
        id: chunkId,
        workspaceId,
        artifactId,
        content: "Anthropic  Inc is a subsidiary of Anthropic",
        index: 0,
      }),
    );
  });

  afterAll(teardownTestDatabase);

  test("trims and collapses whitespace, folding case onto the first writer's row", async () => {
    const data: ExtractionResult = {
      entities: [
        { name: "Anthropic", type: "Organization", metadata: {} },
        { name: " anthropic ", type: "Organization", metadata: {} },
        { name: "Anthropic  Inc", type: "Organization", metadata: {} },
      ],
      relations: [],
    };

    const result = await persistExtractedData(
      data,
      workspaceId,
      chunkId,
      inference,
    );
    expect(isOk(result)).toBe(true);

    const canonical = await entityRepo.findByName("Anthropic", workspaceId);
    const lowercase = await entityRepo.findByName("anthropic", workspaceId);
    const collapsed = await entityRepo.findByName("Anthropic Inc", workspaceId);

    // Whitespace is collapsed and the row's display casing is preserved.
    expect(isOk(canonical) && canonical.value?.name).toBe("Anthropic");
    expect(isOk(collapsed) && collapsed.value?.name).toBe("Anthropic Inc");
    // " anthropic " folds onto "Anthropic" via the (workspace_id, lower(name))
    // uniqueness, so no distinct "anthropic" row exists (the extractor upsert
    // keeps the first writer's casing and doesn't alias the folded variant).
    expect(isOk(lowercase) && lowercase.value).toBe(null);
  });

  test("within-chunk relation endpoint with stray whitespace resolves to the persisted entity", async () => {
    const chunkId2 = crypto.randomUUID();
    await chunkRepo.create(
      ChunkSchema.parse({
        id: chunkId2,
        workspaceId,
        artifactId,
        content: "Anthropic Inc is a subsidiary of Anthropic",
        index: 1,
      }),
    );

    const data: ExtractionResult = {
      entities: [
        { name: "Anthropic", type: "Organization", metadata: {} },
        // Double-space variant of the entity already persisted as
        // "Anthropic Inc" above; the relation below references the
        // single-space form, so exact-match fails and the lenient
        // whitespace/case fallback must resolve it to the same row.
        { name: "Anthropic  Inc", type: "Organization", metadata: {} },
      ],
      relations: [
        {
          fromName: "Anthropic Inc",
          toName: "Anthropic",
          type: "SUBSIDIARY_OF",
          metadata: {},
        },
      ],
    };

    const result = await persistExtractedData(
      data,
      workspaceId,
      chunkId2,
      inference,
    );
    expect(isOk(result)).toBe(true);

    const from = await entityRepo.findByName("Anthropic Inc", workspaceId);
    const to = await entityRepo.findByName("Anthropic", workspaceId);
    expect(isOk(from) && Boolean(from.value)).toBe(true);
    expect(isOk(to) && Boolean(to.value)).toBe(true);

    if (isOk(from) && isOk(to) && from.value && to.value) {
      const relations = await relationRepo.findBetween(
        from.value.id,
        to.value.id,
        workspaceId,
      );
      expect(isOk(relations)).toBe(true);
      if (isOk(relations)) {
        expect(relations.value.some((r) => r.type === "subsidiary_of")).toBe(
          true,
        );
      }
    }
  });
});
