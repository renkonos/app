import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  ArtifactSchema,
  ChunkSchema,
  EMBEDDING_DIMENSION,
  EmbeddingSchema,
  isOk,
  resolveActiveEmbeddingModel,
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

/**
 * `corpusModels` is the authoritative half of the #116 model binding: search
 * trusts it over configuration, so its counts and ordering have to be right
 * against real SQL, not just non-throwing. The unit specs cover the resolution
 * rules; this covers the `count(*)::int` + GROUP BY + ORDER BY that feeds them.
 */
describe("EmbeddingRepository.corpusModels", () => {
  let workspaceId = "";
  let otherWorkspaceId = "";

  const seedEmbedding = async (
    targetWorkspaceId: string,
    artifactId: string,
    model: string,
    index: number,
  ) => {
    const chunkId = crypto.randomUUID();
    await chunkRepo.create(
      ChunkSchema.parse({
        id: chunkId,
        workspaceId: targetWorkspaceId,
        artifactId,
        content: `chunk ${index}`,
        index,
      }),
    );
    await embeddingRepo.create(
      EmbeddingSchema.parse({
        id: crypto.randomUUID(),
        workspaceId: targetWorkspaceId,
        chunkId,
        vector: new Array(EMBEDDING_DIMENSION).fill(0.1),
        model,
      }),
    );
  };

  const seedArtifact = async (targetWorkspaceId: string, hash: string) => {
    const artifactId = crypto.randomUUID();
    await artifactRepo.create(
      ArtifactSchema.parse({
        id: artifactId,
        workspaceId: targetWorkspaceId,
        type: "text",
        title: "Corpus",
        content: "content",
        contentHash: hash,
      }),
    );
    return artifactId;
  };

  beforeAll(async () => {
    workspaceId = await createTestWorkspace("corpus-models");
    otherWorkspaceId = await createTestWorkspace("corpus-models-other");

    const artifactId = await seedArtifact(workspaceId, "corpus-hash");
    // Minority model first, so a passing ordering assertion can't be insertion
    // order in disguise.
    await seedEmbedding(workspaceId, artifactId, "nomic-embed-text", 0);
    await seedEmbedding(workspaceId, artifactId, "bge-m3", 1);
    await seedEmbedding(workspaceId, artifactId, "bge-m3", 2);
    await seedEmbedding(workspaceId, artifactId, "bge-m3", 3);

    const otherArtifactId = await seedArtifact(
      otherWorkspaceId,
      "other-corpus-hash",
    );
    await seedEmbedding(
      otherWorkspaceId,
      otherArtifactId,
      "mxbai-embed-large",
      0,
    );
  });

  test("groups by model, counts rows, and orders count-descending", async () => {
    const result = await embeddingRepo.corpusModels(workspaceId);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual([
      { model: "bge-m3", count: 3 },
      { model: "nomic-embed-text", count: 1 },
    ]);
  });

  test("counts come back as numbers, not Postgres bigint strings", async () => {
    const result = await embeddingRepo.corpusModels(workspaceId);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    for (const row of result.value) expect(typeof row.count).toBe("number");
  });

  test("scopes to one workspace — a neighbour's model never leaks in", async () => {
    const result = await embeddingRepo.corpusModels(workspaceId);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.map((r) => r.model)).not.toContain("mxbai-embed-large");
  });

  test("resolves to the majority model, stranding the minority", async () => {
    const result = await embeddingRepo.corpusModels(workspaceId);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const active = resolveActiveEmbeddingModel({
      corpus: result.value,
      recorded: null,
      configured: "mxbai-embed-large",
    });
    expect(active).toEqual({
      model: "bge-m3",
      source: "corpus",
      strandedModels: ["nomic-embed-text"],
    });
  });

  test("an unembedded workspace reports no corpus at all", async () => {
    const emptyWorkspaceId = await createTestWorkspace("corpus-models-empty");

    const result = await embeddingRepo.corpusModels(emptyWorkspaceId);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual([]);
  });

  test("a repository write invalidates the cached corpus read", async () => {
    const cachedWorkspaceId = await createTestWorkspace("corpus-models-cache");
    const artifactId = await seedArtifact(cachedWorkspaceId, "cache-hash");
    await seedEmbedding(cachedWorkspaceId, artifactId, "bge-m3", 0);

    const before = await embeddingRepo.corpusModels(cachedWorkspaceId);
    await seedEmbedding(cachedWorkspaceId, artifactId, "bge-m3", 1);
    const after = await embeddingRepo.corpusModels(cachedWorkspaceId);

    expect(isOk(before) && before.value).toEqual([
      { model: "bge-m3", count: 1 },
    ]);
    expect(isOk(after) && after.value).toEqual([{ model: "bge-m3", count: 2 }]);
  });
});
