import { describe, expect, test } from "bun:test";
import { isOk, okAsync } from "@onrails/result";
import { RELATION_WEIGHT, type Relation } from "@renkonos/core";
import {
  nextFrontier,
  type RelationFetch,
  topByScore,
  walkRelationScores,
} from "./traversal";

const relation = (
  overrides: Partial<Relation> & Pick<Relation, "fromId" | "toId">,
): Relation => ({
  id: "r",
  workspaceId: "ws",
  type: "RELATED",
  weight: RELATION_WEIGHT.BASELINE,
  confidence: 1,
  metadata: {},
  validFrom: null,
  validTo: null,
  ...overrides,
});

describe("nextFrontier", () => {
  test("propagates score from a frontier entity to its neighbor, scaled by edge weight and hop decay", () => {
    const scores = new Map([["a", 1]]);
    const improved = nextFrontier(
      [relation({ fromId: "a", toId: "b", weight: RELATION_WEIGHT.BASELINE })],
      ["a"],
      scores,
      0.5,
    );
    expect(improved).toEqual(["b"]);
    expect(scores.get("b")).toBe(0.5); // 1 * (1/1) * 0.5
  });

  test("scales propagated score by edge weight relative to baseline", () => {
    const scores = new Map([["a", 2]]);
    nextFrontier(
      [relation({ fromId: "a", toId: "b", weight: 5 })],
      ["a"],
      scores,
      0.5,
    );
    expect(scores.get("b")).toBe(5); // 2 * (5/1) * 0.5
  });

  test("propagates bidirectionally when the neighbor is the relation's source", () => {
    const scores = new Map([["b", 1]]);
    const improved = nextFrontier(
      [relation({ fromId: "a", toId: "b" })],
      ["b"],
      scores,
      0.5,
    );
    expect(improved).toEqual(["a"]);
    expect(scores.get("a")).toBe(0.5);
  });

  test("max-wins: does not overwrite a neighbor's higher existing score", () => {
    const scores = new Map([
      ["a", 1],
      ["b", 10],
    ]);
    const improved = nextFrontier(
      [relation({ fromId: "a", toId: "b" })],
      ["a"],
      scores,
      0.5,
    );
    expect(improved).toEqual([]);
    expect(scores.get("b")).toBe(10);
  });

  test("scales propagated score by edge confidence", () => {
    const scores = new Map([["a", 1]]);
    nextFrontier(
      [relation({ fromId: "a", toId: "b", confidence: 0.3 })],
      ["a"],
      scores,
      0.5,
    );
    expect(scores.get("b")).toBeCloseTo(0.15); // 1 * (1/1) * 0.3 * 0.5
  });

  test("ignores relations whose endpoints are both off the frontier", () => {
    const scores = new Map([["a", 1]]);
    const improved = nextFrontier(
      [relation({ fromId: "x", toId: "y" })],
      ["a"],
      scores,
      0.5,
    );
    expect(improved).toEqual([]);
  });

  test("does not propagate from a source entity with no existing score", () => {
    const scores = new Map<string, number>();
    const improved = nextFrontier(
      [relation({ fromId: "a", toId: "b" })],
      ["a"],
      scores,
      0.5,
    );
    expect(improved).toEqual([]);
    expect(scores.has("b")).toBe(false);
  });
});

describe("walkRelationScores", () => {
  test("hop budget stops propagation before it reaches further neighbors", async () => {
    // chain a -> b -> c; a 1-hop budget should reach b but not c.
    const relations: Relation[] = [
      relation({ fromId: "a", toId: "b" }),
      relation({ fromId: "b", toId: "c" }),
    ];
    const fetch: RelationFetch = (ids) =>
      okAsync(
        relations.filter((r) => ids.includes(r.fromId) || ids.includes(r.toId)),
      );
    const scores = new Map([["a", 1]]);
    const result = await walkRelationScores(["a"], scores, fetch, {
      hops: 1,
      hopDecay: 0.5,
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.has("b")).toBe(true);
    expect(result.value.has("c")).toBe(false);
  });

  test("keeps the maximum candidate score when multiple relations reach the same neighbor", async () => {
    const scores = new Map([
      ["a", 1],
      ["x", 1],
    ]);
    const relations: Relation[] = [
      relation({ fromId: "a", toId: "b", weight: 1 }), // candidate 1*1*0.5 = 0.5
      relation({ fromId: "x", toId: "b", weight: 5 }), // candidate 1*5*0.5 = 2.5
    ];
    const fetch: RelationFetch = () => okAsync(relations);
    const result = await walkRelationScores(["a", "x"], scores, fetch, {
      hops: 1,
      hopDecay: 0.5,
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.get("b")).toBe(2.5);
    // scores map is mutated in place, per walkRelationScores' contract.
    expect(scores.get("b")).toBe(2.5);
  });

  test("of two equal-weight paths, the higher-confidence one wins the neighbor's score", async () => {
    const scores = new Map([
      ["a", 1],
      ["x", 1],
    ]);
    const relations: Relation[] = [
      relation({ fromId: "a", toId: "b", weight: 1, confidence: 1.0 }), // 1*1*1.0*0.5 = 0.5
      relation({ fromId: "x", toId: "b", weight: 1, confidence: 0.3 }), // 1*1*0.3*0.5 = 0.15
    ];
    const fetch: RelationFetch = () => okAsync(relations);
    const result = await walkRelationScores(["a", "x"], scores, fetch, {
      hops: 1,
      hopDecay: 0.5,
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.get("b")).toBeCloseTo(0.5);
  });

  test("a relation the fetch has already pruned by minConfidence is never traversed", async () => {
    // Mirrors how search-service's findForEntities({ minConfidence }) filters
    // noise edges before traversal.ts ever sees them.
    const MIN_CONFIDENCE = 0.25;
    const relations: Relation[] = [
      relation({ fromId: "a", toId: "b", confidence: 0.1 }),
    ];
    const fetch: RelationFetch = (ids) =>
      okAsync(
        relations.filter(
          (r) =>
            r.confidence >= MIN_CONFIDENCE &&
            (ids.includes(r.fromId) || ids.includes(r.toId)),
        ),
      );
    const scores = new Map([["a", 1]]);
    const result = await walkRelationScores(["a"], scores, fetch, {
      hops: 1,
      hopDecay: 0.5,
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.has("b")).toBe(false);
  });

  test("empty frontier short-circuits without calling fetch", async () => {
    let calls = 0;
    const fetch: RelationFetch = () => {
      calls += 1;
      return okAsync([]);
    };
    const scores = new Map<string, number>();
    const result = await walkRelationScores([], scores, fetch, {
      hops: 3,
      hopDecay: 0.5,
    });
    expect(isOk(result)).toBe(true);
    expect(calls).toBe(0);
  });

  describe("asOf filtering", () => {
    const asOf = new Date("2024-01-01T00:00:00.000Z");
    const future = new Date("2024-06-01T00:00:00.000Z");
    const past = new Date("2023-01-01T00:00:00.000Z");

    test("excludes a relation whose validFrom is in the future", async () => {
      const scores = new Map([["a", 1]]);
      const fetch: RelationFetch = () =>
        okAsync([
          relation({
            fromId: "a",
            toId: "b",
            validFrom: future,
            validTo: null,
          }),
        ]);
      const result = await walkRelationScores(["a"], scores, fetch, {
        hops: 1,
        hopDecay: 0.5,
        asOf,
      });
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.value.has("b")).toBe(false);
    });

    test("excludes a relation whose validTo is in the past", async () => {
      const scores = new Map([["a", 1]]);
      const fetch: RelationFetch = () =>
        okAsync([
          relation({ fromId: "a", toId: "b", validFrom: null, validTo: past }),
        ]);
      const result = await walkRelationScores(["a"], scores, fetch, {
        hops: 1,
        hopDecay: 0.5,
        asOf,
      });
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.value.has("b")).toBe(false);
    });

    test("omitting asOf passes every relation regardless of its validity window", async () => {
      const scores = new Map([["a", 1]]);
      const fetch: RelationFetch = () =>
        okAsync([
          relation({
            fromId: "a",
            toId: "b",
            validFrom: future,
            validTo: null,
          }),
        ]);
      const result = await walkRelationScores(["a"], scores, fetch, {
        hops: 1,
        hopDecay: 0.5,
      });
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.value.has("b")).toBe(true);
    });
  });
});

describe("topByScore", () => {
  const scores = new Map([
    ["a", 0.1],
    ["b", 0.9],
    ["c", 0.5],
  ]);

  test.each([
    ["no limit keeps every id in order", undefined, ["a", "b", "c"]],
    ["a limit at or above the size keeps order", 3, ["a", "b", "c"]],
    ["a tighter limit keeps the highest scores", 2, ["b", "c"]],
  ] as const)("%s", (_label, limit, expected) => {
    expect(topByScore(["a", "b", "c"], scores, limit)).toEqual([...expected]);
  });
});

describe("walkRelationScores frontierLimit", () => {
  // Star: seed s reaches n0..n9 with rising weight; each n_i has one leaf l_i.
  const star: Relation[] = Array.from({ length: 10 }, (_, i) => [
    relation({
      id: `s-n${i}`,
      fromId: "s",
      toId: `n${i}`,
      weight: RELATION_WEIGHT.BASELINE * (0.1 + i * 0.1),
    }),
    relation({ id: `n${i}-l${i}`, fromId: `n${i}`, toId: `l${i}` }),
  ]).flat();

  test("expands only the top-K frontier per hop", async () => {
    const fetched: string[][] = [];
    const fetch: RelationFetch = (ids) => {
      fetched.push([...ids]);
      return okAsync(
        star.filter((r) => ids.includes(r.fromId) || ids.includes(r.toId)),
      );
    };
    const result = await walkRelationScores(["s"], new Map([["s", 1]]), fetch, {
      hops: 2,
      hopDecay: 0.5,
      frontierLimit: 3,
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    // Hop 2 fetched only the three strongest neighbors.
    expect(fetched[1]?.sort()).toEqual(["n7", "n8", "n9"]);
    // Every neighbor is still scored; only expansion is capped.
    for (let i = 0; i < 10; i++) expect(result.value.has(`n${i}`)).toBe(true);
    expect(result.value.has("l9")).toBe(true);
    expect(result.value.has("l0")).toBe(false);
  });
});
