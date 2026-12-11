import { describe, expect, it, test } from "bun:test";
import { errAsync, isOk, okAsync } from "@onrails/result";
import type { Entity } from "@renkonos/core";
import type {
  EntityRepository,
  NeighborLink,
  RelationRepository,
} from "@renkonos/storage";
import {
  buildKeyIndex,
  buildNeighborIndex,
  type MergeSuggestion,
  mergeSuggestions,
  neighborBoost,
  normalizeName,
  suggestionsFromIndex,
} from "./resolution-internal";
import { ResolutionService } from "./resolution-service";
import type {
  ResolutionSidecar,
  SplinkPair,
} from "./resolution-sidecar-client";

type EntityTestInput = Partial<Entity> & { name: string };

const entity = (partial: EntityTestInput): Entity => ({
  id: partial.id ?? crypto.randomUUID(),
  workspaceId: partial.workspaceId ?? "p",
  name: partial.name,
  type: partial.type ?? "Organization",
  aliases: partial.aliases ?? [],
  metadata: partial.metadata ?? {},
  createdAt: partial.createdAt,
  updatedAt: partial.updatedAt,
});

describe("normalizeName", () => {
  it.each([
    ["OpenAI", "openai"],
    ["Open-AI ", "openai"],
    ["Open A.I.", "openai"],
    ["anthropic.com", "anthropic"],
    ["x.ai", "x"],
    ["example.org", "example"],
    ["The Beatles", "beatles"],
    ["a Company", "company"],
    ["Café", "cafe"],
    ["Schrödinger", "schrodinger"],
  ] as const)("normalizes %s → %s", (input, expected) => {
    expect(normalizeName(input)).toBe(expected);
  });
});

describe("suggestionsFromIndex", () => {
  test("merges two entities with identical normalized names", () => {
    const a = entity({ id: "a", name: "OpenAI" });
    const b = entity({ id: "b", name: "Open-AI" });
    const sugs = suggestionsFromIndex(buildKeyIndex([a, b]));
    expect(sugs.length).toBe(1);
    expect(sugs[0]?.confidence).toBe(0.9);
    expect(sugs[0]?.reason).toBe("Normalized names match");
  });

  test("merges domain forms with bare names", () => {
    const a = entity({ id: "a", name: "Anthropic" });
    const b = entity({ id: "b", name: "anthropic.com" });
    const sugs = suggestionsFromIndex(buildKeyIndex([a, b]));
    expect(sugs.length).toBe(1);
    expect(sugs[0]?.confidence).toBe(0.9);
  });

  test("merges when one entity's alias matches another's name", () => {
    const a = entity({ id: "a", name: "Anthropic", aliases: ["ANTHROPIC"] });
    const b = entity({ id: "b", name: "ANTHROPIC", aliases: [] });
    const sugs = suggestionsFromIndex(buildKeyIndex([a, b]));
    expect(sugs.length).toBe(1);
    expect(sugs[0]?.confidence).toBe(0.95);
    expect(sugs[0]?.reason).toBe(
      "One entity's name appears as the other's alias",
    );
  });

  test("does not propose self-merges or duplicate pairs", () => {
    const a = entity({
      id: "a",
      name: "Acme",
      aliases: ["acme.com", "Acme Corp"],
    });
    const b = entity({
      id: "b",
      name: "ACME",
      aliases: ["Acme Corp", "acme"],
    });
    // Multiple keys collide for this pair: name<->name, alias<->alias.
    // Should still produce exactly one suggestion at the highest matched score.
    const sugs = suggestionsFromIndex(buildKeyIndex([a, b]));
    expect(sugs.length).toBe(1);
    expect(sugs[0]?.confidence).toBeGreaterThanOrEqual(0.9);
  });

  test("picks the entity with more aliases as the merge target", () => {
    const a = entity({ id: "a", name: "Acme", aliases: [] });
    const b = entity({
      id: "b",
      name: "ACME",
      aliases: ["Acme Corp", "acme.com"],
    });
    const sugs = suggestionsFromIndex(buildKeyIndex([a, b]));
    expect(sugs[0]?.target.id).toBe("b");
    expect(sugs[0]?.source.id).toBe("a");
  });

  test("returns empty when no entities cluster", () => {
    const a = entity({ id: "a", name: "OpenAI" });
    const b = entity({ id: "b", name: "Anthropic" });
    const c = entity({ id: "c", name: "DeepMind" });
    const sugs = suggestionsFromIndex(buildKeyIndex([a, b, c]));
    expect(sugs).toEqual([]);
  });

  test("skips an oversized same-key cluster instead of blowing up O(k^2)", () => {
    // 200 entities all normalizing to the same key would otherwise produce
    // ~20k pairwise suggestions; the cap drops the whole cluster.
    const many = Array.from({ length: 200 }, (_, i) =>
      entity({ id: `dup-${i}`, name: "Unknown" }),
    );
    const sugs = suggestionsFromIndex(buildKeyIndex(many));
    expect(sugs).toEqual([]);
  });

  test("still suggests for clusters at or below the cap", () => {
    // A handful of same-key entities stays within the cap and merges normally.
    const few = Array.from({ length: 5 }, (_, i) =>
      entity({ id: `acme-${i}`, name: "Acme" }),
    );
    const sugs = suggestionsFromIndex(buildKeyIndex(few));
    expect(sugs.length).toBeGreaterThan(0);
  });
});

const opts = { limit: 50, minConfidence: 0.6 };

describe("mergeSuggestions Splink source", () => {
  it("adds a Splink-only pair that no heuristic/embedding path found", () => {
    const a = entity({ id: "a", name: "Globex" });
    const b = entity({ id: "b", name: "Initech" });
    const sugs = mergeSuggestions([a, b], [], opts, [
      { aId: "a", bId: "b", matchProbability: 0.9, explanation: "type: exact" },
    ]);
    expect(sugs).toHaveLength(1);
    expect(sugs[0]?.confidence).toBe(0.9);
    expect(sugs[0]?.reason).toBe("Splink F-S (p=0.900): type: exact");
  });

  it("dedupes a Splink pair against a colliding heuristic pair, highest wins", () => {
    // Same normalized name → key-index gives 0.9; Splink scores the same pair
    // higher, so bestByPair keeps the Splink copy.
    const a = entity({ id: "a", name: "Acme" });
    const b = entity({ id: "b", name: "Acme" });
    const sugs = mergeSuggestions([a, b], [], opts, [
      {
        aId: "a",
        bId: "b",
        matchProbability: 0.99,
        explanation: "name: exact",
      },
    ]);
    expect(sugs).toHaveLength(1);
    expect(sugs[0]?.confidence).toBe(0.99);
    expect(sugs[0]?.reason).toContain("Splink");
  });

  it("is byte-for-byte unchanged when no Splink pairs are supplied", () => {
    const a = entity({ id: "a", name: "Acme" });
    const b = entity({ id: "b", name: "Acme" });
    const baseline = mergeSuggestions([a, b], [], opts);
    expect(mergeSuggestions([a, b], [], opts, [])).toEqual(baseline);
  });
});

const fakeRepo = (entities: Entity[]): EntityRepository =>
  ({
    listForWorkspace: () => okAsync(entities),
    findSimilarPairs: () => okAsync([]),
  }) as unknown as EntityRepository;

const fakeSidecar = (pairs: SplinkPair[]): ResolutionSidecar => ({
  candidates: () => okAsync<SplinkPair[]>(pairs),
});

describe("ResolutionService Splink wiring", () => {
  const a = entity({ id: "a", name: "Globex" });
  const b = entity({ id: "b", name: "Initech" });

  it("flows injected sidecar candidates into suggestions", async () => {
    const svc = new ResolutionService(fakeRepo([a, b]), {
      sidecar: fakeSidecar([
        {
          aId: "a",
          bId: "b",
          matchProbability: 0.9,
          explanation: "type: exact",
        },
      ]),
    });
    const res = await svc.suggestMerges("p");
    expect(isOk(res)).toBe(true);
    if (isOk(res)) {
      expect(res.value).toHaveLength(1);
      expect(res.value[0]?.reason).toContain("Splink");
    }
  });

  it("recovers a sidecar error to no Splink candidates", async () => {
    const errorSidecar: ResolutionSidecar = {
      candidates: () => errAsync(new Error("boom")),
    };
    const svc = new ResolutionService(fakeRepo([a, b]), {
      sidecar: errorSidecar,
    });
    const res = await svc.suggestMerges("p");
    expect(isOk(res)).toBe(true);
    if (isOk(res)) expect(res.value).toHaveLength(0);
  });

  it("is unchanged when no sidecar is configured (default OFF)", async () => {
    const svc = new ResolutionService(fakeRepo([a, b]));
    const res = await svc.suggestMerges("p");
    expect(isOk(res)).toBe(true);
    if (isOk(res)) expect(res.value).toHaveLength(0);
  });
});

const links = (pairs: [string, string][]): NeighborLink[] =>
  pairs.map(([entityId, neighborId]) => ({ entityId, neighborId }));

const suggestion = (
  source: Entity,
  target: Entity,
  confidence: number,
): MergeSuggestion => ({
  source,
  target,
  confidence,
  reason: "Normalized names match",
});

describe("neighborBoost", () => {
  const a = entity({ id: "a", name: "Acme" });
  const b = entity({ id: "b", name: "Acme Inc" });

  it("leaves a pair with no shared neighbors untouched", () => {
    const index = buildNeighborIndex(
      links([
        ["a", "x"],
        ["b", "y"],
      ]),
    );
    expect(neighborBoost(suggestion(a, b, 0.8), index)).toEqual(
      suggestion(a, b, 0.8),
    );
  });

  it("leaves an edgeless pair untouched, so new entities aren't penalised", () => {
    expect(neighborBoost(suggestion(a, b, 0.8), new Map())).toEqual(
      suggestion(a, b, 0.8),
    );
  });

  it("claims half the headroom on a total overlap", () => {
    const index = buildNeighborIndex(
      links([
        ["a", "x"],
        ["b", "x"],
      ]),
    );
    // Jaccard 1.0 → 0.8 + (1 - 0.8) * 0.5 * 1.0
    expect(neighborBoost(suggestion(a, b, 0.8), index).confidence).toBeCloseTo(
      0.9,
      10,
    );
  });

  it("scales the boost by the degree of overlap", () => {
    const index = buildNeighborIndex(
      links([
        ["a", "x"],
        ["a", "y"],
        ["b", "x"],
        ["b", "z"],
      ]),
    );
    // shared {x}, union {x,y,z} → Jaccard 1/3
    expect(neighborBoost(suggestion(a, b, 0.8), index).confidence).toBeCloseTo(
      0.8 + 0.2 * 0.5 * (1 / 3),
      10,
    );
  });

  it("ignores a direct edge between the two entities", () => {
    // a—b only: relatedness, not sameness. Must not boost.
    const index = buildNeighborIndex(
      links([
        ["a", "b"],
        ["b", "a"],
      ]),
    );
    expect(neighborBoost(suggestion(a, b, 0.8), index)).toEqual(
      suggestion(a, b, 0.8),
    );
  });

  it("never exceeds 1.0", () => {
    const index = buildNeighborIndex(
      links([
        ["a", "x"],
        ["b", "x"],
      ]),
    );
    expect(
      neighborBoost(suggestion(a, b, 0.99), index).confidence,
    ).toBeLessThanOrEqual(1);
  });

  it("records the shared count and Jaccard in the reason", () => {
    const index = buildNeighborIndex(
      links([
        ["a", "x"],
        ["b", "x"],
      ]),
    );
    expect(neighborBoost(suggestion(a, b, 0.8), index).reason).toBe(
      "Normalized names match + 1 shared neighbor (Jaccard 1.00)",
    );
  });
});

const fakeRelationRepo = (neighbors: NeighborLink[]): RelationRepository =>
  ({
    neighborIdsFor: () => okAsync(neighbors),
  }) as unknown as RelationRepository;

describe("ResolutionService neighbor-overlap wiring", () => {
  const a = entity({ id: "a", name: "Acme" });
  const b = entity({ id: "b", name: "Acme" });

  it("lifts a candidate over minConfidence on shared neighbors", async () => {
    const shared = fakeRelationRepo(
      links([
        ["a", "x"],
        ["b", "x"],
      ]),
    );
    const svc = new ResolutionService(fakeRepo([a, b]), {
      relationRepo: shared,
    });
    // Name match scores 0.90; the boost must push it past a 0.95 floor that
    // would otherwise drop it.
    const res = await svc.suggestMerges("p", { minConfidence: 0.95 });
    expect(isOk(res)).toBe(true);
    if (isOk(res)) {
      expect(res.value).toHaveLength(1);
      expect(res.value[0]?.confidence).toBeCloseTo(0.95, 10);
      expect(res.value[0]?.reason).toContain("shared neighbor");
    }
  });

  it("degrades to the unboosted ranking when the relations read fails", async () => {
    const failing = {
      neighborIdsFor: () => errAsync(new Error("boom")),
    } as unknown as RelationRepository;
    const svc = new ResolutionService(fakeRepo([a, b]), {
      relationRepo: failing,
    });
    const res = await svc.suggestMerges("p");
    expect(isOk(res)).toBe(true);
    if (isOk(res)) {
      expect(res.value).toHaveLength(1);
      expect(res.value[0]?.confidence).toBe(0.9);
    }
  });

  it("is unchanged when no relationRepo is supplied (default OFF)", async () => {
    const svc = new ResolutionService(fakeRepo([a, b]));
    const res = await svc.suggestMerges("p");
    expect(isOk(res)).toBe(true);
    if (isOk(res)) expect(res.value[0]?.confidence).toBe(0.9);
  });
});
