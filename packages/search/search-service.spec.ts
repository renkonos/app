import { describe, expect, test } from "bun:test";
import { errAsync, isOk, ResultAsync } from "@onrails/result";
import {
  type CorpusModel,
  EMBEDDING_DIMENSION,
  EmbeddingModelMismatchError,
  RELATION_WEIGHT,
  SettingsSchema,
} from "@renkonos/core";
import { type InferenceProvider, ok, okAsync } from "@renkonos/inference";
import type {
  ChunkRepository,
  ChunkWithArtifact,
  EmbeddingRepository,
  EntityRepository,
  EntitySimilar,
  InsertQueryTraceInput,
  QueryTraceRepository,
  RelationFilter,
  RelationRepository,
} from "@renkonos/storage";
import type { Reranker } from "./reranker-client";
import {
  passesArtifactFilters,
  passesDistanceFloor,
  type SearchResult,
  SearchService,
} from "./search-service";

/** Joined chunk+artifact rows a `findManyWithArtifact` mock hands back. */
const joinedRows = (ids: string[]): ChunkWithArtifact[] =>
  ids.map((id) => ({
    chunk: { id, content: `content ${id}` } as ChunkWithArtifact["chunk"],
    artifact: {
      id,
      title: `artifact ${id}`,
      type: "text",
    } as ChunkWithArtifact["artifact"],
  }));

// These tests exercise fusion mechanics (RRF combination, minScore gating,
// reranking), so they pin equal branch weights and the textbook K to keep the
// expected orderings independent of the production fusion tuning (#138, which
// weights vector far above the auxiliaries — covered by settings.spec.ts and
// the HotPotQA per-arm eval).
const FUSION_MECHANICS = {
  rrfK: 60,
  vectorWeight: 1,
  lexicalWeight: 1,
  graphWeight: 1,
  graphResonance: false,
} as const;
const settings = SettingsSchema.parse({ fusion: FUSION_MECHANICS });

const mockInference: InferenceProvider = {
  getDefaultEmbeddingModel: () => ok("nomic-embed-text"),
  verifyAvailability: () => okAsync(undefined),
  embed: () => okAsync(new Array(EMBEDDING_DIMENSION).fill(0.2)),
  embedBatch: (texts) =>
    okAsync(texts.map(() => new Array(EMBEDDING_DIMENSION).fill(0.2))),
  complete: () => okAsync("mock response"),
  chat: () => okAsync({ content: "mock response" }),
};

describe("SearchService minScore", () => {
  const mockEmbeddingRepo = {
    corpusModels: () => okAsync([]),
    searchSimilar: () =>
      okAsync([
        { chunkId: "1", distance: 0.1 },
        { chunkId: "2", distance: 0.5 },
        { chunkId: "3", distance: 0.9 },
      ]),
  } as unknown as EmbeddingRepository;

  const mockChunkRepo = {
    findManyWithArtifact: (ids: string[]) => okAsync(joinedRows(ids)),
    searchLexical: () =>
      okAsync([
        { chunkId: "3", score: 1.2 },
        { chunkId: "2", score: 0.8 },
      ]),
  } as unknown as ChunkRepository;

  test("filters search results by minScore gate in options", async () => {
    const searchService = new SearchService(
      mockEmbeddingRepo,
      mockChunkRepo,
      settings,
      { inference: mockInference },
    );

    const result = await searchService.search("test query", "profile", {
      minScore: 0.6,
    });

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.length).toBe(2);
      expect(result.value[0]?.chunk.id).toBe("2");
      expect(result.value[0]?.distance).toBe(0.5);
      expect(result.value[1]?.chunk.id).toBe("1");
      expect(result.value[1]?.distance).toBe(0.1);
    }
  });

  test("filters search results by minScore gate in settings", async () => {
    const settingsWithMinScore = SettingsSchema.parse({
      searchMinScore: 0.2,
      fusion: FUSION_MECHANICS,
    });

    const searchService = new SearchService(
      mockEmbeddingRepo,
      mockChunkRepo,
      settingsWithMinScore,
      { inference: mockInference },
    );

    const result = await searchService.search("test query", "profile");
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.length).toBe(1);
      expect(result.value[0]?.distance).toBe(0.1);
    }
  });

  test("fuses vector and lexical ranks with RRF", async () => {
    const searchService = new SearchService(
      mockEmbeddingRepo,
      mockChunkRepo,
      settings,
      { inference: mockInference },
    );

    const result = await searchService.search("test query", "profile", {
      limit: 3,
    });

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toHaveLength(3);
    expect(result.value[0]?.chunk.id).toBe("3");
    expect(result.value[0]?.hybridScore).toBeGreaterThan(
      result.value[1]?.hybridScore ?? 0,
    );
    expect(result.value[1]?.chunk.id).toBe("2");
    expect(result.value[1]?.lexicalScore).toBeDefined();
    expect(result.value[2]?.chunk.id).toBe("1");
  });

  test("reranker reorders the hybrid pool and stamps rerankScore", async () => {
    // Hybrid order is [3, 2, 1]; the reranker flips it by scoring the last
    // pool position highest, so chunk 1 should end up first.
    let seen: { query: string; documents: string[] } | undefined;
    const reranker: Reranker = {
      rerank: (query, documents) => {
        seen = { query, documents };
        return okAsync(
          documents.map((_, index) => ({
            index,
            score: index, // last document wins
          })),
        );
      },
    };

    const searchService = new SearchService(
      mockEmbeddingRepo,
      mockChunkRepo,
      settings,
      { inference: mockInference, reranker },
    );

    const result = await searchService.search("test query", "profile", {
      limit: 3,
    });

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value[0]?.chunk.id).toBe("1");
    expect(result.value[0]?.rerankScore).toBe(2);
    expect(result.value[2]?.chunk.id).toBe("3");
    // The reranker saw the chunk contents, not ids.
    expect(seen?.documents).toContain("content 1");
  });

  test("a lexical-only hit survives the minScore vector-distance ceiling", async () => {
    // chunk "L" is found only by lexical search, so it has no vector distance
    // (+Infinity). A naive `distance <= minScore` filter would drop it; hybrid
    // retrieval must keep it.
    const vectorOnly = {
      corpusModels: () => okAsync([]),
      searchSimilar: () =>
        okAsync([
          { chunkId: "1", distance: 0.1 },
          { chunkId: "2", distance: 0.9 }, // beyond the ceiling, correctly dropped
        ]),
    } as unknown as EmbeddingRepository;

    const withLexicalOnly = {
      findManyWithArtifact: (ids: string[]) => okAsync(joinedRows(ids)),
      searchLexical: () => okAsync([{ chunkId: "L", score: 1.0 }]),
    } as unknown as ChunkRepository;

    const searchService = new SearchService(
      vectorOnly,
      withLexicalOnly,
      settings,
      { inference: mockInference },
    );

    const result = await searchService.search("test query", "profile", {
      minScore: 0.5,
    });

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const ids = result.value.map((r) => r.chunk.id);
    expect(ids).toContain("L"); // lexical-only hit kept
    expect(ids).toContain("1"); // vector hit within the ceiling kept
    expect(ids).not.toContain("2"); // vector hit beyond the ceiling dropped
  });

  test("a reranker failure degrades to the base hybrid order", async () => {
    const failing: Reranker = {
      rerank: () => errAsync(new Error("sidecar down")),
    };
    const searchService = new SearchService(
      mockEmbeddingRepo,
      mockChunkRepo,
      settings,
      { inference: mockInference, reranker: failing },
    );

    const result = await searchService.search("test query", "profile", {
      limit: 3,
    });
    expect(isOk(result)).toBe(true);
    // Falls back to fused order [3, 2, 1] instead of erroring.
    if (isOk(result)) expect(result.value[0]?.chunk.id).toBe("3");
  });
});

describe("SearchService joined hydration (M4.2)", () => {
  test("hydrates 150 fused candidates with a single findManyWithArtifact call", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => String(i));
    let calls = 0;

    const embeddingRepo = {
      corpusModels: () => okAsync([]),
      searchSimilar: () =>
        okAsync(ids.map((id, i) => ({ chunkId: id, distance: i / 1000 }))),
    } as unknown as EmbeddingRepository;

    const chunkRepo = {
      findManyWithArtifact: (chunkIds: string[]) => {
        calls++;
        return okAsync(joinedRows(chunkIds));
      },
      searchLexical: () => okAsync([]),
    } as unknown as ChunkRepository;

    const searchService = new SearchService(
      embeddingRepo,
      chunkRepo,
      settings,
      { inference: mockInference },
    );

    const result = await searchService.search("test query", "profile", {
      limit: 150,
    });

    expect(isOk(result)).toBe(true);
    // Was ~300 (findById chunk + findById artifact per candidate); now 1.
    expect(calls).toBe(1);
    if (!isOk(result)) return;
    expect(result.value).toHaveLength(150);
    for (const r of result.value) {
      expect(r.artifact).not.toHaveProperty("content");
    }
  });
});

describe("SearchService per-artifact diversity cap (M5.2)", () => {
  /** Joined rows where each chunk is tagged with an explicit artifact id. */
  const joinedRowsFor = (
    chunkArtifact: Record<string, string>,
  ): ChunkWithArtifact[] =>
    Object.entries(chunkArtifact).map(([id, artifactId]) => ({
      chunk: { id, content: `content ${id}` } as ChunkWithArtifact["chunk"],
      artifact: {
        id: artifactId,
        title: `artifact ${artifactId}`,
        type: "text",
      } as ChunkWithArtifact["artifact"],
    }));

  test("caps a dominant artifact at ceil(k/3) and backfills from other artifacts", async () => {
    // Artifact "dom" holds the 10 best vector scores; "b" and "c" only show
    // up further down the ranking. k=10, cap=ceil(10/3)=4 — the fused hybrid
    // order alone would return 10/10 from "dom".
    const domIds = Array.from({ length: 10 }, (_, i) => `dom-${i}`);
    const bIds = ["b-0", "b-1", "b-2"];
    const cIds = ["c-0", "c-1", "c-2"];
    const allIds = [...domIds, ...bIds, ...cIds];

    const chunkArtifact: Record<string, string> = {};
    for (const id of domIds) chunkArtifact[id] = "dom";
    for (const id of bIds) chunkArtifact[id] = "b";
    for (const id of cIds) chunkArtifact[id] = "c";

    const embeddingRepo = {
      corpusModels: () => okAsync([]),
      searchSimilar: () =>
        okAsync(allIds.map((id, i) => ({ chunkId: id, distance: i / 100 }))),
    } as unknown as EmbeddingRepository;

    const chunkRepo = {
      findManyWithArtifact: (ids: string[]) =>
        okAsync(
          joinedRowsFor(chunkArtifact).filter((r) => ids.includes(r.chunk.id)),
        ),
      searchLexical: () => okAsync([]),
    } as unknown as ChunkRepository;

    const searchService = new SearchService(
      embeddingRepo,
      chunkRepo,
      settings,
      { inference: mockInference },
    );

    const result = await searchService.search("test query", "profile", {
      limit: 10,
    });

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toHaveLength(10);
    const domCount = result.value.filter((r) => r.artifact.id === "dom").length;
    expect(domCount).toBeLessThanOrEqual(4);
    expect(result.value.some((r) => r.artifact.id === "b")).toBe(true);
    expect(result.value.some((r) => r.artifact.id === "c")).toBe(true);
  });

  test("single-artifact workspace still returns k results (cap backfills from same artifact)", async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `chunk-${i}`);
    const chunkArtifact: Record<string, string> = {};
    for (const id of ids) chunkArtifact[id] = "only";

    const embeddingRepo = {
      corpusModels: () => okAsync([]),
      searchSimilar: () =>
        okAsync(ids.map((id, i) => ({ chunkId: id, distance: i / 100 }))),
    } as unknown as EmbeddingRepository;

    const chunkRepo = {
      findManyWithArtifact: (chunkIds: string[]) =>
        okAsync(
          joinedRowsFor(chunkArtifact).filter((r) =>
            chunkIds.includes(r.chunk.id),
          ),
        ),
      searchLexical: () => okAsync([]),
    } as unknown as ChunkRepository;

    const searchService = new SearchService(
      embeddingRepo,
      chunkRepo,
      settings,
      { inference: mockInference },
    );

    const result = await searchService.search("test query", "profile", {
      limit: 10,
    });

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    // Cap alone would allow only 4; backfill must restore the rest.
    expect(result.value).toHaveLength(10);
  });
});

describe("passesArtifactFilters (#205)", () => {
  const hit = (createdAt: string, metadata: unknown = {}) =>
    ({
      artifact: {
        id: "a",
        title: "t",
        type: "note",
        metadata,
        createdAt: new Date(createdAt),
      },
    }) as SearchResult;

  test("date window keeps inside, drops outside", () => {
    const filters = {
      dateFrom: "2026-01-01T00:00:00Z",
      dateTo: "2026-12-31T00:00:00Z",
    };
    expect(passesArtifactFilters(hit("2026-06-01T00:00:00Z"), filters)).toBe(
      true,
    );
    expect(passesArtifactFilters(hit("2025-06-01T00:00:00Z"), filters)).toBe(
      false,
    );
    expect(passesArtifactFilters(hit("2027-06-01T00:00:00Z"), filters)).toBe(
      false,
    );
  });

  test("sourceTrust matches the artifact's provenance label", () => {
    const web = hit("2026-06-01T00:00:00Z", { sourceTrust: "web" });
    expect(passesArtifactFilters(web, { sourceTrust: "web" })).toBe(true);
    expect(passesArtifactFilters(web, { sourceTrust: "user" })).toBe(false);
  });

  test("unparseable date bound drops nothing", () => {
    expect(
      passesArtifactFilters(hit("2026-06-01T00:00:00Z"), {
        dateFrom: "not-a-date",
      }),
    ).toBe(true);
  });

  test("no filters keeps everything", () => {
    expect(passesArtifactFilters(hit("2026-06-01T00:00:00Z"), {})).toBe(true);
  });
});

describe("passesDistanceFloor", () => {
  test("keeps a vector hit at or under the ceiling, drops one beyond it", () => {
    expect(passesDistanceFloor({ distance: 0.3 }, 0.5)).toBe(true);
    expect(passesDistanceFloor({ distance: 0.5 }, 0.5)).toBe(true);
    expect(passesDistanceFloor({ distance: 0.9 }, 0.5)).toBe(false);
  });

  test("keeps a non-vector hit (Infinity distance) regardless of the ceiling", () => {
    expect(
      passesDistanceFloor({ distance: Number.POSITIVE_INFINITY }, 0.5),
    ).toBe(true);
  });

  test("keeps everything when no ceiling is set", () => {
    expect(passesDistanceFloor({ distance: 0.9 }, undefined)).toBe(true);
    expect(
      passesDistanceFloor({ distance: Number.POSITIVE_INFINITY }, undefined),
    ).toBe(true);
  });
});

describe("SearchService embed memoization (M4.3)", () => {
  test("embeds the query once per search, not twice (vector + graph)", async () => {
    let embedCallCount = 0;
    const spyingInference: InferenceProvider = {
      ...mockInference,
      embed: (query, opts) => {
        embedCallCount++;
        return mockInference.embed(query, opts);
      },
    };

    const mockEmbeddingRepo = {
      corpusModels: () => okAsync([]),
      searchSimilar: () =>
        okAsync([
          { chunkId: "1", distance: 0.1 },
          { chunkId: "2", distance: 0.5 },
        ]),
    } as unknown as EmbeddingRepository;

    const mockChunkRepo = {
      findManyWithArtifact: (ids: string[]) => okAsync(joinedRows(ids)),
      searchLexical: () => okAsync([]),
    } as unknown as ChunkRepository;

    const A = { id: "a", name: "Alan", type: "person" };
    const entityRepo = {
      findByNameSearch: () => okAsync([A]),
      searchSimilar: () => okAsync([A]),
      findMany: (ids: string[]) =>
        okAsync([A].filter((e) => ids.includes(e.id))),
    } as unknown as EntityRepository;

    const relationRepo = {
      findForEntities: () => okAsync([]),
      findChunkIdsForEntities: () => okAsync([]),
    } as unknown as RelationRepository;

    const searchService = new SearchService(
      mockEmbeddingRepo,
      mockChunkRepo,
      settings,
      {
        inference: spyingInference,
        entityRepo,
        relationRepo,
      },
    );

    const result = await searchService.search("test query", "workspace");
    expect(isOk(result)).toBe(true);
    expect(embedCallCount).toBe(1); // Was 2 before M4.3
  });

  test("embed failure: both vector & graph legs degrade correctly", async () => {
    const failingInference: InferenceProvider = {
      getDefaultEmbeddingModel: () => ok("nomic-embed-text"),
      verifyAvailability: () => okAsync(undefined),
      embed: () => errAsync(new Error("embed service down")),
      embedBatch: (texts) =>
        okAsync(texts.map(() => new Array(EMBEDDING_DIMENSION).fill(0.2))),
      complete: () => okAsync("mock response"),
      chat: () => okAsync({ content: "mock response" }),
    };

    const mockEmbeddingRepo = {
      corpusModels: () => okAsync([]),
      searchSimilar: () =>
        okAsync([
          { chunkId: "1", distance: 0.1 },
          { chunkId: "2", distance: 0.5 },
        ]),
    } as unknown as EmbeddingRepository;

    const mockChunkRepo = {
      findManyWithArtifact: (ids: string[]) => okAsync(joinedRows(ids)),
      searchLexical: () =>
        okAsync([
          { chunkId: "L", score: 1.0 }, // Lexical-only hit
        ]),
    } as unknown as ChunkRepository;

    const A = { id: "a", name: "Alan", type: "person" };
    const entityRepo = {
      findByNameSearch: () => okAsync([A]),
      searchSimilar: () => okAsync([] as EntitySimilar[]), // Semantic seeds fail
      findMany: (ids: string[]) =>
        okAsync([A].filter((e) => ids.includes(e.id))),
    } as unknown as EntityRepository;

    const relationRepo = {
      findForEntities: () => okAsync([]),
      findChunkIdsForEntities: () => okAsync([]),
    } as unknown as RelationRepository;

    const searchService = new SearchService(
      mockEmbeddingRepo,
      mockChunkRepo,
      settings,
      {
        inference: failingInference,
        entityRepo,
        relationRepo,
      },
    );

    const result = await searchService.search("test query", "workspace");

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    // Vector leg degraded (no semantic embed), graph semantic seeds degraded.
    // But lexical hit survives.
    const ids = result.value.map((r) => r.chunk.id);
    expect(ids).toContain("L"); // Lexical hit kept
    // Vector hits would be dropped because embed failed
    expect(ids).not.toContain("1");
    expect(ids).not.toContain("2");
  });
});

describe("SearchService asOf (temporal graph branch)", () => {
  const INVALIDATED_AT = new Date("2020-01-01T00:00:00.000Z");
  const A = { id: "a", name: "Ada", type: "person" };
  const B = { id: "b", name: "Babbage", type: "person" };
  // Ada —KNOWS→ Babbage, a fact that stopped being true at INVALIDATED_AT.
  const rAB = {
    id: "r",
    fromId: "a",
    toId: "b",
    type: "KNOWS",
    weight: RELATION_WEIGHT.BASELINE,
    confidence: 1,
    validFrom: null,
    validTo: INVALIDATED_AT,
  };

  // Babbage's chunk is reachable ONLY by walking the KNOWS relation out from
  // the Ada seed — so it surfaces iff that relation is valid at `asOf`.
  const entityRepo = {
    findByNameSearch: () => okAsync([A]),
    searchSimilar: () => okAsync([]),
    findMany: (ids: string[]) =>
      okAsync([A, B].filter((e) => ids.includes(e.id))),
  } as unknown as EntityRepository;

  const relationRepo = {
    findForEntities: () => okAsync([rAB]),
    findChunkIdsForEntities: (ids: string[]) =>
      okAsync(ids.includes("b") ? [{ chunkId: "bc", entityId: "b" }] : []),
  } as unknown as RelationRepository;

  const chunkRepo = {
    findManyWithArtifact: (ids: string[]) => okAsync(joinedRows(ids)),
    searchLexical: () => okAsync([]),
  } as unknown as ChunkRepository;

  const embeddingRepo = {
    corpusModels: () => okAsync([]),
    searchSimilar: () => okAsync([]),
  } as unknown as EmbeddingRepository;

  const service = () =>
    new SearchService(embeddingRepo, chunkRepo, settings, {
      inference: mockInference,
      entityRepo,
      relationRepo,
    });

  test("relation is walked for asOf before it was invalidated", async () => {
    const result = await service().searchWithGraphContext("ada", "ws", {
      isolateArm: "graph",
      includeGraphContext: true,
      asOf: "2019-06-01T00:00:00.000Z",
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.results.map((r) => r.chunk.id)).toContain("bc");
    const rels = result.value.graphContext?.relations ?? [];
    expect(rels).toHaveLength(1);
    expect(rels[0]?.validTo).toBe(INVALIDATED_AT.toISOString());
    expect(rels[0]?.validFrom).toBeNull();
  });

  test("relation is excluded for asOf after it was invalidated", async () => {
    const result = await service().searchWithGraphContext("ada", "ws", {
      isolateArm: "graph",
      includeGraphContext: true,
      asOf: "2020-06-01T00:00:00.000Z",
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.results.map((r) => r.chunk.id)).not.toContain("bc");
    expect(result.value.graphContext?.relations ?? []).toHaveLength(0);
  });

  test("graph context keeps the top-40 of 50 relations by weight × confidence (M5.4)", async () => {
    const entities = Array.from({ length: 10 }, (_, i) => ({
      id: `e${i}`,
      name: `entity ${i}`,
      type: "person",
    }));
    // 50 relations, strength 1..50 shuffled (×7 mod 50 is a permutation).
    // weight and confidence both vary but weight × confidence = strength / 50,
    // so the top-40 kept must be exactly strengths 11..50.
    const rels = Array.from({ length: 50 }, (_, k) => {
      const strength = ((k * 7) % 50) + 1;
      const weight = ((strength - 1) % 10) + 1;
      return {
        id: `r${k}`,
        fromId: `e${k % 10}`,
        toId: `e${(k + 3) % 10}`,
        type: `REL_${strength}`,
        weight,
        confidence: strength / (50 * weight),
        validFrom: null,
        validTo: null,
      };
    });

    const manyEntityRepo = {
      findByNameSearch: () => okAsync(entities),
      searchSimilar: () => okAsync([]),
      findMany: (ids: string[]) =>
        okAsync(entities.filter((e) => ids.includes(e.id))),
    } as unknown as EntityRepository;
    const manyRelationRepo = {
      findForEntities: () => okAsync(rels),
      findChunkIdsForEntities: () => okAsync([]),
    } as unknown as RelationRepository;

    const svc = new SearchService(embeddingRepo, chunkRepo, settings, {
      inference: mockInference,
      entityRepo: manyEntityRepo,
      relationRepo: manyRelationRepo,
    });

    const result = await svc.searchWithGraphContext("entity", "ws", {
      isolateArm: "graph",
      includeGraphContext: true,
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;

    const kept = result.value.graphContext?.relations ?? [];
    expect(kept).toHaveLength(40);
    const strengths = kept.map((r) => Number(r.type.slice("REL_".length)));
    expect([...strengths].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 40 }, (_, i) => i + 11),
    );
    // Strongest-first order within the kept set.
    const products = kept.map((r) => r.weight * r.confidence);
    expect(products).toEqual([...products].sort((a, b) => b - a));
  });

  test("omitting asOf defaults to now — invalidated relation excluded", async () => {
    const result = await service().searchWithGraphContext("ada", "ws", {
      isolateArm: "graph",
      includeGraphContext: true,
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    // rAB's validTo (2020) is long past "now" — relation must not walk, and
    // Babbage's chunk (only reachable via that relation) must not seed.
    expect(result.value.results.map((r) => r.chunk.id)).not.toContain("bc");
    expect(result.value.graphContext?.relations ?? []).toHaveLength(0);
  });
});

describe("SearchService confidence-weighted walk (M5.5)", () => {
  // Seed Ada fans out three equal-weight edges differing only in confidence:
  // full confidence to Babbage, borderline-above-floor to Curie, and
  // below-floor to Darwin.
  const A = { id: "a", name: "Ada", type: "person" };
  const B = { id: "b", name: "Babbage", type: "person" };
  const C = { id: "c", name: "Curie", type: "person" };
  const D = { id: "d", name: "Darwin", type: "person" };

  const baseRelation = {
    weight: RELATION_WEIGHT.BASELINE,
    validFrom: null,
    validTo: null,
  };
  const rHigh = {
    id: "r1",
    fromId: "a",
    toId: "b",
    type: "KNOWS",
    confidence: 1.0,
    ...baseRelation,
  };
  const rLow = {
    id: "r2",
    fromId: "a",
    toId: "c",
    type: "KNOWS",
    confidence: 0.3,
    ...baseRelation,
  };
  const rPruned = {
    id: "r3",
    fromId: "a",
    toId: "d",
    type: "KNOWS",
    confidence: 0.1,
    ...baseRelation,
  };
  const allRelations = [rHigh, rLow, rPruned];

  const entityRepo = {
    findByNameSearch: () => okAsync([A]),
    searchSimilar: () => okAsync([]),
    findMany: (ids: string[]) =>
      okAsync([A, B, C, D].filter((e) => ids.includes(e.id))),
  } as unknown as EntityRepository;

  // Mimics the real repository's minConfidence SQL predicate (relation.ts
  // `relationFilterConditions`) so this exercises the same pruning the
  // search service relies on, without a live database.
  const relationRepo = {
    findForEntities: (
      ids: string[],
      _workspaceId: string,
      filter?: RelationFilter,
    ) =>
      okAsync(
        allRelations.filter(
          (r) =>
            (ids.includes(r.fromId) || ids.includes(r.toId)) &&
            (filter?.minConfidence === undefined ||
              r.confidence >= filter.minConfidence),
        ),
      ),
    findChunkIdsForEntities: (ids: string[]) =>
      okAsync(
        [
          { chunkId: "chunkB", entityId: "b" },
          { chunkId: "chunkC", entityId: "c" },
          { chunkId: "chunkD", entityId: "d" },
        ].filter((l) => ids.includes(l.entityId)),
      ),
  } as unknown as RelationRepository;

  const chunkRepo = {
    findManyWithArtifact: (ids: string[]) => okAsync(joinedRows(ids)),
    searchLexical: () => okAsync([]),
  } as unknown as ChunkRepository;

  const embeddingRepo = {
    corpusModels: () => okAsync([]),
    searchSimilar: () => okAsync([]),
  } as unknown as EmbeddingRepository;

  const service = () =>
    new SearchService(embeddingRepo, chunkRepo, settings, {
      inference: mockInference,
      entityRepo,
      relationRepo,
    });

  test("of two equal-weight paths, the higher-confidence path's chunk ranks higher", async () => {
    const result = await service().search("ada", "ws", {
      isolateArm: "graph",
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const ids = result.value.map((r) => r.chunk.id);
    expect(ids).toContain("chunkB");
    expect(ids).toContain("chunkC");
    expect(ids.indexOf("chunkB")).toBeLessThan(ids.indexOf("chunkC"));
  });

  test("an edge below minConfidence is pruned before traversal — its chunk never surfaces", async () => {
    const result = await service().search("ada", "ws", {
      isolateArm: "graph",
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.map((r) => r.chunk.id)).not.toContain("chunkD");
  });
});

describe("SearchService query-trace recording (#110)", () => {
  const embeddingRepo = {
    corpusModels: () => okAsync([]),
    searchSimilar: () =>
      okAsync([
        { chunkId: "1", distance: 0.1 },
        { chunkId: "2", distance: 0.5 },
      ]),
  } as unknown as EmbeddingRepository;
  const chunkRepo = {
    findManyWithArtifact: (ids: string[]) => okAsync(joinedRows(ids)),
    searchLexical: () => okAsync([{ chunkId: "2", score: 0.8 }]),
  } as unknown as ChunkRepository;

  const makeTraceRepo = () => {
    const inserts: InsertQueryTraceInput[] = [];
    const repo = {
      insert: (event: InsertQueryTraceInput) => {
        inserts.push(event);
        return okAsync(undefined);
      },
      listByTraceId: () => okAsync([]),
    } as unknown as QueryTraceRepository;
    return { repo, inserts };
  };

  const service = (queryTraceRepo: QueryTraceRepository) =>
    new SearchService(embeddingRepo, chunkRepo, settings, {
      inference: mockInference,
      queryTraceRepo,
    });

  test("records one retrieval event when a traceId is present", async () => {
    const { repo, inserts } = makeTraceRepo();
    const result = await service(repo).search("who owns x", "profile", {
      traceId: "turn-1",
    });
    expect(isOk(result)).toBe(true);
    await Promise.resolve();
    expect(inserts).toHaveLength(1);
    const event = inserts[0];
    expect(event?.kind).toBe("retrieval");
    expect(event?.traceId).toBe("turn-1");
    if (event?.payload.kind === "retrieval") {
      expect(event.payload.hits.length).toBeGreaterThan(0);
      expect(event.payload.hits[0]?.chunkId).toBeTruthy();
    }
  });

  test("sanitizes a lexical-only hit's Infinity distance to null in the trace payload", async () => {
    // A lexical-only hit has no vector distance (+Infinity sentinel, see
    // search-service's own minScore-ceiling test above). RetrievalTraceHitSchema
    // rejects non-finite numbers, so this must be normalized to null before
    // the trace event is recorded, not passed through as raw Infinity.
    const withLexicalOnly = {
      findManyWithArtifact: (ids: string[]) => okAsync(joinedRows(ids)),
      searchLexical: () => okAsync([{ chunkId: "L", score: 1.0 }]),
    } as unknown as ChunkRepository;

    const { repo, inserts } = makeTraceRepo();
    const result = await new SearchService(
      embeddingRepo,
      withLexicalOnly,
      settings,
      { inference: mockInference, queryTraceRepo: repo },
    ).search("who owns x", "profile", { traceId: "turn-3" });

    expect(isOk(result)).toBe(true);
    await Promise.resolve();
    expect(inserts).toHaveLength(1);
    const event = inserts[0];
    if (event?.payload.kind === "retrieval") {
      const lexicalHit = event.payload.hits.find((h) => h.chunkId === "L");
      expect(lexicalHit?.distance).toBeNull();
    }
  });

  test("records nothing when no traceId is supplied", async () => {
    const { repo, inserts } = makeTraceRepo();
    const result = await service(repo).search("who owns x", "profile", {});
    expect(isOk(result)).toBe(true);
    await Promise.resolve();
    expect(inserts).toHaveLength(0);
  });

  test("a trace-write failure never breaks the query path", async () => {
    const repo = {
      insert: () => errAsync(new Error("trace sink down")),
      listByTraceId: () => okAsync([]),
    } as unknown as QueryTraceRepository;
    const result = await service(repo).search("who owns x", "profile", {
      traceId: "turn-2",
    });
    expect(isOk(result)).toBe(true);
  });
});

/** The slice of `EmbeddingOptions` these probes care about. */
type EmbedProbeOptions = { model?: string };

/** Models handed to the embedder and to the similarity SQL, in call order. */
type Probe = { embedded: string[]; searched: string[] };

describe("SearchService corpus↔query embedding-model binding (#116)", () => {
  /**
   * Records which model each stage was handed, so a test can assert the query
   * embedder and the SQL scope agree with the corpus rather than with config.
   */
  const harness = (corpus: CorpusModel[], configuredDefault: string) => {
    const probe: Probe = { embedded: [], searched: [] };
    const inference: InferenceProvider = {
      ...mockInference,
      getDefaultEmbeddingModel: () => ok(configuredDefault),
      embed: (_text, opts?: EmbedProbeOptions) => {
        probe.embedded.push(opts?.model ?? "<none>");
        return okAsync(new Array(EMBEDDING_DIMENSION).fill(0.2));
      },
    } as InferenceProvider;
    const embeddingRepo = {
      corpusModels: () => okAsync(corpus),
      searchSimilar: (
        _vector: number[],
        _workspaceId: string,
        model: string,
      ) => {
        probe.searched.push(model);
        return okAsync([{ chunkId: "1", distance: 0.1 }]);
      },
    } as unknown as EmbeddingRepository;
    const chunkRepo = {
      findManyWithArtifact: (ids: string[]) => okAsync(joinedRows(ids)),
      searchLexical: () => okAsync([]),
    } as unknown as ChunkRepository;
    const service = new SearchService(embeddingRepo, chunkRepo, settings, {
      inference,
    });
    return { service, probe };
  };

  const corpusOf = (model: string, count = 100): CorpusModel[] => [
    { model, count },
  ];

  test("the corpus decides the query model, not the provider default", async () => {
    const { service, probe } = harness(corpusOf("bge-m3"), "nomic-embed-text");

    const result = await service.search("who owns x", "profile", {});

    expect(isOk(result)).toBe(true);
    // The configured default is embedded speculatively, then discarded: the
    // vector actually compared is re-embedded with the corpus model.
    expect(probe.embedded).toEqual(["nomic-embed-text", "bge-m3"]);
    expect(probe.searched).toEqual(["bge-m3"]);
  });

  test("a corpus that agrees with the default reuses the speculative embed", async () => {
    const { service, probe } = harness(corpusOf("bge-m3"), "bge-m3");

    const result = await service.search("who owns x", "profile", {});

    expect(isOk(result)).toBe(true);
    expect(probe.embedded).toEqual(["bge-m3"]);
    expect(probe.searched).toEqual(["bge-m3"]);
  });

  test("changing the configured default does not change the query model", async () => {
    const before = harness(corpusOf("bge-m3"), "bge-m3");
    const after = harness(corpusOf("bge-m3"), "mxbai-embed-large");

    await before.service.search("who owns x", "profile", {});
    const result = await after.service.search("who owns x", "profile", {});

    // The config default moved; the corpus did not, so neither does the
    // query: the last (compared) embed and the SQL scope stay on the corpus.
    expect(isOk(result)).toBe(true);
    expect(after.probe.embedded.at(-1)).toBe(before.probe.embedded.at(-1));
    expect(after.probe.searched).toEqual(before.probe.searched);
    expect(after.probe.searched).toEqual(["bge-m3"]);
  });

  test("an empty corpus falls back to the configured default", async () => {
    const { service, probe } = harness([], "nomic-embed-text");

    const result = await service.search("who owns x", "profile", {});

    expect(isOk(result)).toBe(true);
    expect(probe.embedded).toEqual(["nomic-embed-text"]);
  });

  test("an explicit model still wins — the eval sweep picks its embedder", async () => {
    const { service, probe } = harness(corpusOf("bge-m3"), "nomic-embed-text");

    const result = await service.search("who owns x", "profile", {
      model: "bge-m3",
    });

    expect(isOk(result)).toBe(true);
    expect(probe.embedded).toEqual(["bge-m3"]);
  });

  test("a model the corpus can't serve fails the search instead of scoring garbage", async () => {
    const { service, probe } = harness(corpusOf("bge-m3"), "nomic-embed-text");

    const result = await service.search("who owns x", "profile", {
      model: "mxbai-embed-large",
    });

    expect(isOk(result)).toBe(false);
    const error = isOk(result) ? undefined : result.error;
    expect(error).toBeInstanceOf(EmbeddingModelMismatchError);
    expect(error?.message).toContain("bun run db:reembed");
    // Nothing was embedded or compared — it stopped before spending inference.
    expect(probe.embedded).toEqual([]);
    expect(probe.searched).toEqual([]);
  });

  test("an inference failure still degrades to the other branches", async () => {
    const probe: Probe = { embedded: [], searched: [] };
    const inference = {
      ...mockInference,
      getDefaultEmbeddingModel: () => ok("bge-m3"),
      embed: () => errAsync(new Error("ollama down")),
    } as InferenceProvider;
    const embeddingRepo = {
      corpusModels: () => okAsync(corpusOf("bge-m3")),
      searchSimilar: () => {
        probe.searched.push("called");
        return okAsync([]);
      },
    } as unknown as EmbeddingRepository;
    const chunkRepo = {
      findManyWithArtifact: (ids: string[]) => okAsync(joinedRows(ids)),
      searchLexical: () => okAsync([{ chunkId: "2", score: 0.8 }]),
    } as unknown as ChunkRepository;

    const result = await new SearchService(embeddingRepo, chunkRepo, settings, {
      inference,
    }).search("who owns x", "profile", {});

    // Mismatch is fatal; a dead embedder is not — lexical still answers.
    expect(isOk(result)).toBe(true);
    expect(probe.searched).toEqual([]);
  });
});

describe("SearchService query embed overlaps the corpus-model read", () => {
  test("the default-model embed starts before corpusModels resolves", async () => {
    const events: string[] = [];
    const inference = {
      ...mockInference,
      getDefaultEmbeddingModel: () => ok("bge-m3"),
      embed: () => {
        events.push("embed");
        return okAsync(new Array(EMBEDDING_DIMENSION).fill(0.2));
      },
    } as InferenceProvider;
    const embeddingRepo = {
      corpusModels: () => {
        events.push("corpus:start");
        return ResultAsync.fromSafePromise(
          Bun.sleep(5).then(() => {
            events.push("corpus:end");
            return [{ model: "bge-m3", count: 1 }];
          }),
        );
      },
      searchSimilar: () => okAsync([]),
    } as unknown as EmbeddingRepository;
    const chunkRepo = {
      findManyWithArtifact: (ids: string[]) => okAsync(joinedRows(ids)),
      searchLexical: () => okAsync([]),
    } as unknown as ChunkRepository;

    const result = await new SearchService(embeddingRepo, chunkRepo, settings, {
      inference,
    }).search("who owns x", "profile", { isolateArm: "vector" });

    expect(isOk(result)).toBe(true);
    expect(events).toEqual(["embed", "corpus:start", "corpus:end"]);
  });
});

/** One `findForEntities` call as the graph-cap probe saw it. */
type HopCall = { ids: string[]; limit?: number };

describe("SearchService graph fan-out caps", () => {
  // Seed s fans out to 300 neighbours (distinct strengths); each neighbour
  // reaches one leaf. Uncapped, hop 2 would expand all 300 and chunk lookup
  // would take all 601 entities.
  const fanout = 300;
  const relations = Array.from({ length: fanout }, (_, i) => [
    {
      id: `s-n${i}`,
      fromId: "s",
      toId: `n${i}`,
      type: "KNOWS",
      weight: RELATION_WEIGHT.BASELINE * (1 + i / fanout),
      confidence: 1,
      validFrom: null,
      validTo: null,
    },
    {
      id: `n${i}-l${i}`,
      fromId: `n${i}`,
      toId: `l${i}`,
      type: "KNOWS",
      weight: RELATION_WEIGHT.BASELINE,
      confidence: 1,
      validFrom: null,
      validTo: null,
    },
  ]).flat();

  const harness = (mode: "bfs" | "ppr") => {
    const hops: HopCall[] = [];
    const chunkLookups: string[][] = [];
    const entityRepo = {
      findByNameSearch: () => okAsync([{ id: "s", name: "Seed", type: "x" }]),
      searchSimilar: () => okAsync([]),
      findMany: () => okAsync([]),
    } as unknown as EntityRepository;
    const relationRepo = {
      findForEntities: (
        ids: string[],
        _workspaceId: string,
        _filter?: RelationFilter,
        limit?: number,
      ) => {
        hops.push({ ids: [...ids], limit });
        return okAsync(
          relations.filter(
            (r) => ids.includes(r.fromId) || ids.includes(r.toId),
          ),
        );
      },
      findChunkIdsForEntities: (ids: string[]) => {
        chunkLookups.push([...ids]);
        return okAsync([]);
      },
    } as unknown as RelationRepository;
    const service = new SearchService(
      {
        corpusModels: () => okAsync([]),
        searchSimilar: () => okAsync([]),
      } as unknown as EmbeddingRepository,
      {
        findManyWithArtifact: (ids: string[]) => okAsync(joinedRows(ids)),
        searchLexical: () => okAsync([]),
      } as unknown as ChunkRepository,
      SettingsSchema.parse({
        fusion: FUSION_MECHANICS,
        graphTraversal: { mode },
      }),
      { inference: mockInference, entityRepo, relationRepo },
    );
    return { service, hops, chunkLookups };
  };

  test.each(["bfs", "ppr"] as const)(
    "%s: per-hop frontier, relation fetch, and chunk lookup are all capped",
    async (mode) => {
      const { service, hops, chunkLookups } = harness(mode);

      const result = await service.search("seed", "ws", {
        isolateArm: "graph",
      });

      expect(isOk(result)).toBe(true);
      expect(hops).toHaveLength(2);
      expect(hops.every((h) => h.limit === 2000)).toBe(true);
      // Hop 2 expands only the strongest 50 neighbours.
      expect(hops[1]?.ids).toHaveLength(50);
      expect(hops[1]?.ids).toContain(`n${fanout - 1}`);
      expect(hops[1]?.ids).not.toContain("n0");
      expect(chunkLookups[0]?.length).toBe(200);
    },
  );
});
