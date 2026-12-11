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

// This suite validates the opt-in graph-resonance multiplier in isolation, so
// it uses equal branch weights and enables `graphResonance` explicitly. The
// production defaults instead weight vector far above the auxiliaries and leave
// resonance off, because the multiplier demotes vector-only relevant docs on
// real multi-hop retrieval (#138).
const settings = SettingsSchema.parse({
  fusion: {
    rrfK: 60,
    vectorWeight: 1,
    lexicalWeight: 1,
    graphWeight: 1,
    graphResonance: true,
  },
});

// Vectors unique to this suite: other test files seed fill(0.2) embeddings
// into the same global HNSW index, and identical vectors made both chunks tie
// at distance 0 — the A/B vector rank order then depended on HNSW scan order
// and flipped between runs. A distinct axis direction with a small tilt for B
// fixes vector ranks by construction: A at distance 0, B at ~0.1, everything
// from other suites at ~0.97.
const axisVector = (tilt: number): number[] => {
  const v = new Array(EMBEDDING_DIMENSION).fill(0);
  v[0] = 1;
  v[1] = tilt;
  return v;
};
const queryVector = axisVector(0);

const mockInference: InferenceProvider = {
  getDefaultEmbeddingModel: () => ok("nomic-embed-text"),
  verifyAvailability: () => okAsync(undefined),
  embed: () => okAsync([...queryVector]),
  embedBatch: (texts) => okAsync(texts.map(() => [...queryVector])),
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
 * Seeds two chunks for the query "anthropic research":
 *  - chunkB is the only lexical hit (its text shares a lexeme with the
 *    query; chunkA's does not, so it never enters the lexical branch even
 *    though the query is OR-joined — see `orJoinQuery`) and is vector rank 2
 *    → wins plain RRF.
 *  - chunkA is vector rank 1 and evidence-linked to the entity "anthropic",
 *    so the graph branch surfaces it (vector+graph hit).
 */
async function seedResonanceCase(): Promise<{
  workspaceId: string;
  chunkAId: string;
  chunkBId: string;
}> {
  const workspaceId = await createTestWorkspace("resonance");
  const artifactId = crypto.randomUUID();
  await artifactRepo.create(
    ArtifactSchema.parse({
      id: artifactId,
      workspaceId,
      type: "text",
      title: "Resonance",
      content: "seed",
      contentHash: "hash-resonance",
    }),
  );

  const chunkAId = crypto.randomUUID();
  const chunkBId = crypto.randomUUID();
  const chunkText: Record<string, string> = {
    // No lexeme shared with the query "anthropic research" — chunkA reaches
    // the fused ranking only via the graph branch (entity evidence below),
    // not lexically, even under the OR-joined query.
    [chunkAId]: "our organization builds products",
    [chunkBId]: "anthropic research anthropic research anthropic research",
  };
  for (const [index, id] of [chunkAId, chunkBId].entries()) {
    await chunkRepo.create(
      ChunkSchema.parse({
        id,
        workspaceId,
        artifactId,
        content: chunkText[id],
        index,
      }),
    );
    await embeddingRepo.create(
      EmbeddingSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        chunkId: id,
        // A = query vector (distance 0), B tilted (~0.1): fixed vector ranks.
        vector: id === chunkAId ? axisVector(0) : axisVector(0.5),
        model: "nomic-embed-text",
      }),
    );
  }

  // Entity "anthropic" evidenced only in chunkA → graph branch lifts A.
  const entity = unwrapOk(
    await entityRepo.upsert(
      EntitySchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        name: "anthropic",
        type: "Organization",
      }),
    ),
  );
  await relationRepo.createEvidence(
    EvidenceSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      entityId: entity.id,
      chunkId: chunkAId,
    }),
  );

  return { workspaceId, chunkAId, chunkBId };
}

test("graph agreement reorders a hit above a stronger-lexical chunk", async () => {
  const { workspaceId, chunkAId, chunkBId } = await seedResonanceCase();

  // Two-branch baseline: no entity/relation repos → graph branch off.
  const plain = new SearchService(embeddingRepo, chunkRepo, settings, {
    inference: mockInference,
  });
  const plainResults = unwrapOk(
    await plain.search("anthropic research", workspaceId),
  );
  const plainOrder = plainResults.map((r) => r.chunk.id);
  // Stronger lexical chunk leads without the graph branch.
  expect(plainOrder.indexOf(chunkBId)).toBeLessThan(
    plainOrder.indexOf(chunkAId),
  );
  expect(plainResults.every((r) => r.graphScore === undefined)).toBe(true);

  // Three-branch: graph branch active via injected repos.
  const resonant = new SearchService(embeddingRepo, chunkRepo, settings, {
    inference: mockInference,
    entityRepo,
    relationRepo,
  });
  const resonantResults = unwrapOk(
    await resonant.search("anthropic research", workspaceId),
  );
  const resonantOrder = resonantResults.map((r) => r.chunk.id);
  // Both are 2-branch hits (A: vector+graph, B: lexical+vector), so the ×1.3
  // resonance multiplier cancels and A wins on raw RRF: its graph rank-1 term
  // (1/61) beats B's vector rank-2 term (1/62). Deterministic — every rank is
  // fixed by construction.
  expect(resonantOrder.indexOf(chunkAId)).toBeLessThan(
    resonantOrder.indexOf(chunkBId),
  );
  const hitA = resonantResults.find((r) => r.chunk.id === chunkAId);
  expect(hitA?.graphScore).toBeGreaterThan(0);
});
