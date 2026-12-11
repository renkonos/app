import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ok, okAsync } from "@onrails/result";
import {
  ArtifactSchema,
  ChunkSchema,
  isOk,
  isRelationCurrentlyValid,
  type Relation,
} from "@renkonos/core";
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

/**
 * #252: "I live in Berlin" then "I moved to Lisbon" used to leave two open
 * `lives_in` edges, so every current-state read reported two homes. The
 * assertions arrive in separate chunks, so this can only be verified against
 * a real database — the reconciliation reads back what earlier chunks wrote.
 */
describe("persistExtractedData: single-valued supersession", () => {
  const entityRepo = new EntityRepository();
  const relationRepo = new RelationRepository();
  const artifactRepo = new ArtifactRepository();
  const chunkRepo = new ChunkRepository();

  let workspaceId = "";
  const artifactId = crypto.randomUUID();
  let chunkIndex = 0;

  beforeAll(async () => {
    await setupTestDatabase();
    workspaceId = await createTestWorkspace("extraction-supersession-test");
    await artifactRepo.create(
      ArtifactSchema.parse({
        id: artifactId,
        workspaceId,
        type: "text",
        title: "Seed",
        content: "Ada moved around",
        contentHash: "hash-supersession",
      }),
    );
  });

  afterAll(teardownTestDatabase);

  /** Persists one relation as its own chunk, the way ingestion would. */
  const assertRelation = async (
    fromName: string,
    toName: string,
    type: string,
    chunkId = crypto.randomUUID(),
  ): Promise<void> => {
    await chunkRepo.create(
      ChunkSchema.parse({
        id: chunkId,
        workspaceId,
        artifactId,
        content: `${fromName} ${type} ${toName}`,
        index: chunkIndex++,
      }),
    );
    const data = parseExtractionResultValue({
      entities: [
        { name: fromName, type: "Person" },
        { name: toName, type: "Location" },
      ],
      relations: [{ fromName, toName, type }],
    });
    if (!data) throw new Error("extraction fixture failed to parse");
    const result = await persistExtractedData(
      data,
      workspaceId,
      chunkId,
      inference,
    );
    if (!isOk(result)) throw result.error;
  };

  const edgeBetween = async (
    fromName: string,
    toName: string,
    type: string,
  ): Promise<Relation> => {
    const from = await entityRepo.findByName(fromName, workspaceId);
    const to = await entityRepo.findByName(toName, workspaceId);
    if (!isOk(from) || !isOk(to) || !from.value || !to.value) {
      throw new Error(`expected ${fromName} and ${toName} to resolve`);
    }
    const found = await relationRepo.findBetween(
      from.value.id,
      to.value.id,
      workspaceId,
    );
    if (!isOk(found)) throw found.error;
    const edges = found.value.filter((r) => r.type === type);
    expect(edges).toHaveLength(1);
    const [edge] = edges;
    if (!edge) throw new Error(`no ${type} edge ${fromName} -> ${toName}`);
    return edge;
  };

  test("a later contradicting assertion closes the earlier one", async () => {
    await assertRelation("Ada", "Berlin", "LIVES_IN");
    await assertRelation("Ada", "Lisbon", "LIVES_IN");

    const berlin = await edgeBetween("Ada", "Berlin", "lives_in");
    const lisbon = await edgeBetween("Ada", "Lisbon", "lives_in");

    expect(berlin.validTo).not.toBeNull();
    expect(isRelationCurrentlyValid(berlin)).toBe(false);
    expect(isRelationCurrentlyValid(lisbon)).toBe(true);
    expect(lisbon.validTo ?? null).toBeNull();

    // Superseded, not retracted: an as-of query in the old window must still
    // find Berlin.
    expect(berlin.invalidatedAt ?? null).toBeNull();
    expect(berlin.metadata.supersededBy).toBe(lisbon.id);
  });

  test("re-extracting the superseded chunk leaves it closed", async () => {
    const chunkId = crypto.randomUUID();
    await assertRelation("Ada", "Berlin", "LIVES_IN", chunkId);
    const berlin = await edgeBetween("Ada", "Berlin", "lives_in");
    // edgeBetween asserts exactly one row, so this also covers "the partial
    // unique index still dedupes re-assertions".
    expect(berlin.validTo).not.toBeNull();
    expect(
      isRelationCurrentlyValid(await edgeBetween("Ada", "Lisbon", "lives_in")),
    ).toBe(true);
  });

  test("multi-valued predicates keep every assertion open", async () => {
    await assertRelation("Ada", "Grace", "KNOWS");
    await assertRelation("Ada", "Alan", "KNOWS");

    const grace = await edgeBetween("Ada", "Grace", "knows");
    const alan = await edgeBetween("Ada", "Alan", "knows");
    expect(isRelationCurrentlyValid(grace)).toBe(true);
    expect(isRelationCurrentlyValid(alan)).toBe(true);
  });

  test("recordedAt is preserved across re-extraction", async () => {
    const before = await edgeBetween("Ada", "Lisbon", "lives_in");
    await assertRelation("Ada", "Lisbon", "LIVES_IN");
    const after = await edgeBetween("Ada", "Lisbon", "lives_in");
    // createdAt is refreshed by the upsert; recordedAt is the belief-time
    // anchor and must not move (#252, G4).
    expect(after.recordedAt).toEqual(before.recordedAt);
  });
});
