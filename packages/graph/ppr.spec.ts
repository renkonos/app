import { describe, expect, test } from "bun:test";
import { isOk, okAsync } from "@onrails/result";
import { RELATION_WEIGHT, type Relation } from "@renkonos/core";
import {
  collectEgoGraph,
  personalizedPageRank,
  personalizedPageRankScores,
} from "./ppr";
import type { RelationFetch } from "./traversal";

const relation = (
  overrides: Partial<Relation> & Pick<Relation, "id" | "fromId" | "toId">,
): Relation => ({
  workspaceId: "ws",
  type: "RELATED",
  weight: RELATION_WEIGHT.BASELINE,
  confidence: 1,
  metadata: {},
  validFrom: null,
  validTo: null,
  ...overrides,
});

const DEFAULT_OPTIONS = {
  restartProbability: 0.15,
  iterations: 50,
  tolerance: 1e-6,
};

describe("personalizedPageRank", () => {
  test("propagates mass from a seed to its neighbor", () => {
    const edges = [relation({ id: "r1", fromId: "a", toId: "b" })];
    const result = personalizedPageRank(
      new Map([["a", 1]]),
      edges,
      DEFAULT_OPTIONS,
    );
    expect(result.get("a")).toBeGreaterThan(0);
    expect(result.get("b")).toBeGreaterThan(0);
    // The seed keeps more mass than the one-hop neighbor thanks to restart.
    expect(result.get("a")).toBeGreaterThan(result.get("b") ?? 0);
  });

  test("corroboration: a node reachable by two independent paths outscores one reachable by one", () => {
    // Two seeds (a, x) both link to b; c is only reachable from a.
    const edges = [
      relation({ id: "r1", fromId: "a", toId: "b" }),
      relation({ id: "r2", fromId: "x", toId: "b" }),
      relation({ id: "r3", fromId: "a", toId: "c" }),
    ];
    const result = personalizedPageRank(
      new Map([
        ["a", 1],
        ["x", 1],
      ]),
      edges,
      DEFAULT_OPTIONS,
    );
    // b is corroborated by two seeds; c only by one — b must score higher,
    // which a max-wins best-path walk (BFS) could never express since both
    // are exactly one hop from an equal-strength seed.
    expect(result.get("b")).toBeGreaterThan(result.get("c") ?? 0);
  });

  test("a single outgoing edge's weight cancels out of the row-normalized transition", () => {
    // PPR is row-stochastic: a source with one outgoing edge sends its full
    // mass down it regardless of that edge's weight (mass * weight/weight).
    // Weight only matters relative to *other* outgoing edges — see below.
    const strong = personalizedPageRank(
      new Map([["a", 1]]),
      [relation({ id: "r1", fromId: "a", toId: "b", weight: 5 })],
      DEFAULT_OPTIONS,
    );
    const weak = personalizedPageRank(
      new Map([["a", 1]]),
      [relation({ id: "r1", fromId: "a", toId: "b", weight: 1 })],
      DEFAULT_OPTIONS,
    );
    expect(strong.get("b")).toBeCloseTo(weak.get("b") ?? 0, 5);
  });

  test("scales propagated mass by edge weight when competing with another edge", () => {
    const edges = [
      relation({ id: "r1", fromId: "a", toId: "b", weight: 5 }),
      relation({ id: "r2", fromId: "a", toId: "c", weight: 1 }),
    ];
    const result = personalizedPageRank(
      new Map([["a", 1]]),
      edges,
      DEFAULT_OPTIONS,
    );
    expect(result.get("b")).toBeGreaterThan(result.get("c") ?? 0);
  });

  test("scales propagated mass by edge confidence when competing with another edge", () => {
    const edges = [
      relation({ id: "r1", fromId: "a", toId: "b", confidence: 1.0 }),
      relation({ id: "r2", fromId: "a", toId: "c", confidence: 0.2 }),
    ];
    const result = personalizedPageRank(
      new Map([["a", 1]]),
      edges,
      DEFAULT_OPTIONS,
    );
    expect(result.get("b")).toBeGreaterThan(result.get("c") ?? 0);
  });

  test("an isolated seed with no edges keeps its teleport-only mass", () => {
    const result = personalizedPageRank(
      new Map([["a", 1]]),
      [],
      DEFAULT_OPTIONS,
    );
    expect(result.get("a")).toBe(1);
  });

  test("converges within tolerance on a small fixed graph", () => {
    const edges = [
      relation({ id: "r1", fromId: "a", toId: "b" }),
      relation({ id: "r2", fromId: "b", toId: "c" }),
      relation({ id: "r3", fromId: "c", toId: "a" }),
    ];
    const many = personalizedPageRank(new Map([["a", 1]]), edges, {
      ...DEFAULT_OPTIONS,
      iterations: 200,
    });
    const few = personalizedPageRank(new Map([["a", 1]]), edges, {
      ...DEFAULT_OPTIONS,
      iterations: 30,
    });
    for (const node of ["a", "b", "c"]) {
      expect(many.get(node) ?? 0).toBeCloseTo(few.get(node) ?? 0, 4);
    }
  });
});

describe("collectEgoGraph", () => {
  test("hop budget bounds which edges are collected", async () => {
    // chain a -> b -> c; a 1-hop budget should collect a-b but not b-c.
    const relations: Relation[] = [
      relation({ id: "r1", fromId: "a", toId: "b" }),
      relation({ id: "r2", fromId: "b", toId: "c" }),
    ];
    const fetch: RelationFetch = (ids) =>
      okAsync(
        relations.filter((r) => ids.includes(r.fromId) || ids.includes(r.toId)),
      );
    const result = await collectEgoGraph(["a"], fetch, 1, undefined);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.map((r) => r.id)).toEqual(["r1"]);
  });

  test("excludes relations invalid at asOf", async () => {
    const future = new Date("2024-06-01T00:00:00.000Z");
    const asOf = new Date("2024-01-01T00:00:00.000Z");
    const fetch: RelationFetch = () =>
      okAsync([
        relation({ id: "r1", fromId: "a", toId: "b", validFrom: future }),
      ]);
    const result = await collectEgoGraph(["a"], fetch, 1, asOf);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual([]);
  });

  test("empty frontier short-circuits without calling fetch", async () => {
    let calls = 0;
    const fetch: RelationFetch = () => {
      calls += 1;
      return okAsync([]);
    };
    const result = await collectEgoGraph([], fetch, 3, undefined);
    expect(isOk(result)).toBe(true);
    expect(calls).toBe(0);
  });
});

describe("personalizedPageRankScores", () => {
  test("mutates and returns the scores map, per walkRelationScores' contract", async () => {
    const edges: Relation[] = [relation({ id: "r1", fromId: "a", toId: "b" })];
    const fetch: RelationFetch = () => okAsync(edges);
    const scores = new Map([["a", 1]]);
    const result = await personalizedPageRankScores(["a"], scores, fetch, {
      hops: 1,
      asOf: undefined,
      ...DEFAULT_OPTIONS,
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toBe(scores);
    expect(scores.get("b")).toBeGreaterThan(0);
  });

  test("empty frontier short-circuits without calling fetch", async () => {
    let calls = 0;
    const fetch: RelationFetch = () => {
      calls += 1;
      return okAsync([]);
    };
    const scores = new Map<string, number>();
    const result = await personalizedPageRankScores([], scores, fetch, {
      hops: 2,
      asOf: undefined,
      ...DEFAULT_OPTIONS,
    });
    expect(isOk(result)).toBe(true);
    expect(calls).toBe(0);
  });
});

/**
 * Reference PPR that re-reduces each adjacency list every round — the
 * pre-precompute implementation, kept here as the oracle that hoisting the
 * out-weight sums out of the loop changed no scores.
 */
const referencePpr = (
  seeds: ReadonlyMap<string, number>,
  edges: readonly Relation[],
  alpha: number,
  iterations: number,
): Map<string, number> => {
  const adjacency = new Map<string, Array<[string, number]>>();
  const link = (from: string, to: string, w: number) =>
    adjacency.set(from, [...(adjacency.get(from) ?? []), [to, w]]);
  for (const e of edges) {
    const w = (e.weight / RELATION_WEIGHT.BASELINE) * e.confidence;
    link(e.fromId, e.toId, w);
    link(e.toId, e.fromId, w);
  }
  const mass = [...seeds.values()].reduce((a, b) => a + b, 0);
  const restart = new Map([...seeds].map(([id, s]) => [id, s / mass]));
  const nodes = new Set([...restart.keys(), ...adjacency.keys()]);
  let p = new Map(restart);
  for (let round = 0; round < iterations; round++) {
    const next = new Map(
      [...nodes].map((n) => [n, alpha * (restart.get(n) ?? 0)]),
    );
    let dangling = 0;
    for (const [source, m] of p) {
      const out = adjacency.get(source) ?? [];
      const total = out.reduce((sum, [, w]) => sum + w, 0);
      if (total === 0) {
        dangling += m;
        continue;
      }
      for (const [to, w] of out) {
        next.set(to, (next.get(to) ?? 0) + (1 - alpha) * m * (w / total));
      }
    }
    for (const n of nodes) {
      next.set(
        n,
        (next.get(n) ?? 0) + (1 - alpha) * dangling * (restart.get(n) ?? 0),
      );
    }
    p = next;
  }
  return p;
};

describe("personalizedPageRank out-weight precompute", () => {
  test("scores match the per-round reduce reference", () => {
    const edges = [
      relation({
        id: "r1",
        fromId: "a",
        toId: "b",
        weight: 3,
        confidence: 0.9,
      }),
      relation({ id: "r2", fromId: "b", toId: "c", weight: 0.5 }),
      relation({ id: "r3", fromId: "c", toId: "a", confidence: 0.4 }),
      relation({ id: "r4", fromId: "c", toId: "d", weight: 2 }),
      relation({ id: "r5", fromId: "e", toId: "a", weight: 1.5 }),
    ];
    const seeds = new Map([
      ["a", 0.7],
      ["c", 0.3],
    ]);
    const options = { ...DEFAULT_OPTIONS, iterations: 25, tolerance: 0 };
    const actual = personalizedPageRank(seeds, edges, options);
    const expected = referencePpr(seeds, edges, 0.15, 25);
    expect([...actual.keys()].sort()).toEqual([...expected.keys()].sort());
    for (const [node, score] of expected) {
      expect(actual.get(node) ?? 0).toBeCloseTo(score, 12);
    }
  });
});

describe("collectEgoGraph frontierLimit", () => {
  test("expands only the strongest-reached nodes, but keeps their edges", async () => {
    const relations: Relation[] = [
      relation({ id: "weak", fromId: "a", toId: "w", weight: 0.2 }),
      relation({ id: "strong", fromId: "a", toId: "s", weight: 4 }),
      relation({ id: "w-x", fromId: "w", toId: "x" }),
      relation({ id: "s-y", fromId: "s", toId: "y" }),
    ];
    const fetched: string[][] = [];
    const fetch: RelationFetch = (ids) => {
      fetched.push([...ids]);
      return okAsync(
        relations.filter((r) => ids.includes(r.fromId) || ids.includes(r.toId)),
      );
    };
    const result = await collectEgoGraph(["a"], fetch, 2, undefined, 1);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(fetched[1]).toEqual(["s"]);
    expect(result.value.map((r) => r.id).sort()).toEqual([
      "s-y",
      "strong",
      "weak",
    ]);
  });
});
