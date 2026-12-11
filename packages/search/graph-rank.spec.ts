import { describe, expect, test } from "bun:test";
import type { EntityChunkLink } from "@renkonos/storage";
import {
  combineEvidence,
  GRAPH_CANDIDATE_LIMIT,
  hubDamping,
  rankChunksByEntityEvidence,
} from "./graph-rank";

const link = (chunkId: string, entityId: string): EntityChunkLink => ({
  chunkId,
  entityId,
});

describe("hubDamping", () => {
  test("leaves a single-chunk entity undamped", () => {
    expect(hubDamping(1)).toBe(1);
  });

  test("decays monotonically with degree and never reaches zero", () => {
    const degrees = [1, 2, 5, 10, 50, 500];
    const damped = degrees.map(hubDamping);
    for (let i = 1; i < damped.length; i++) {
      expect(damped[i]).toBeLessThan(damped[i - 1] as number);
    }
    expect(damped.at(-1)).toBeGreaterThan(0);
  });

  test("treats a degree below one as one", () => {
    expect(hubDamping(0)).toBe(1);
  });
});

describe("combineEvidence", () => {
  test("no evidence scores zero", () => {
    expect(combineEvidence([])).toBe(0);
  });

  test("a single evidence passes through", () => {
    expect(combineEvidence([0.4])).toBeCloseTo(0.4, 10);
  });

  test("more evidence at the same strength strictly outranks less", () => {
    expect(combineEvidence([0.3, 0.3])).toBeGreaterThan(combineEvidence([0.3]));
    expect(combineEvidence([0.3, 0.3, 0.3])).toBeGreaterThan(
      combineEvidence([0.3, 0.3]),
    );
  });

  test("saturates towards 1 without exceeding it", () => {
    // Saturation is the point: piling on evidence never sums past the vector
    // branch's scale, it only asymptotes.
    expect(combineEvidence([0.9, 0.9, 0.9])).toBeLessThan(1);
    expect(combineEvidence([0.9, 0.9, 0.9])).toBeGreaterThan(0.99);
    expect(combineEvidence(Array(100).fill(0.9))).toBeLessThanOrEqual(1);
  });

  test("clamps out-of-range evidence rather than inverting the score", () => {
    expect(combineEvidence([1.5])).toBe(1);
    expect(combineEvidence([-0.5, 0.4])).toBeCloseTo(0.4, 10);
  });
});

describe("rankChunksByEntityEvidence", () => {
  test("ranks a chunk supported by two entities above one supported by a stronger single entity", () => {
    // The multi-hop case the old max-wins rule could not express: `bridge`
    // links both seeds, `single` links only the stronger one.
    const links = [
      link("bridge", "e1"),
      link("bridge", "e2"),
      link("single", "e1"),
      link("other", "e2"),
    ];
    const scores = new Map([
      ["e1", 0.5],
      ["e2", 0.35],
    ]);

    const ranked = rankChunksByEntityEvidence(links, scores, 10);

    expect(ranked[0]?.chunkId).toBe("bridge");
    expect(ranked.map((r) => r.chunkId)).toEqual(["bridge", "single", "other"]);
  });

  test("damps a hub entity so it cannot flatten the ranking", () => {
    // `hub` touches every chunk; `rare` touches one. The rare co-mention wins.
    const chunks = ["c1", "c2", "c3", "c4", "c5", "c6"];
    const links = [...chunks.map((c) => link(c, "hub")), link("c6", "rare")];
    const scores = new Map([
      ["hub", 1],
      ["rare", 0.5],
    ]);

    const ranked = rankChunksByEntityEvidence(links, scores, 10);

    expect(ranked[0]?.chunkId).toBe("c6");
    expect(ranked[0]?.graphScore).toBeGreaterThan(
      ranked[1]?.graphScore as number,
    );
  });

  test("produces distinct scores where max-wins produced one tier", () => {
    // Same entity score everywhere, differing only in evidence count — the
    // shape that used to collapse into a single alphabetically-ordered tier.
    const links = [
      link("a", "e1"),
      link("b", "e1"),
      link("b", "e2"),
      link("c", "e1"),
      link("c", "e2"),
      link("c", "e3"),
    ];
    const scores = new Map([
      ["e1", 0.5],
      ["e2", 0.5],
      ["e3", 0.5],
    ]);

    const ranked = rankChunksByEntityEvidence(links, scores, 10);

    expect(ranked.map((r) => r.chunkId)).toEqual(["c", "b", "a"]);
    expect(new Set(ranked.map((r) => r.graphScore)).size).toBe(3);
  });

  test("ignores links to entities the walk did not score", () => {
    const links = [link("c1", "scored"), link("c2", "unscored")];
    const scores = new Map([["scored", 0.5]]);

    const ranked = rankChunksByEntityEvidence(links, scores, 10);

    expect(ranked.map((r) => r.chunkId)).toEqual(["c1"]);
  });

  test("is independent of the order links arrive in", () => {
    const links = [
      link("a", "e1"),
      link("a", "e2"),
      link("b", "e2"),
      link("b", "e3"),
    ];
    const scores = new Map([
      ["e1", 0.6],
      ["e2", 0.4],
      ["e3", 0.25],
    ]);

    const forward = rankChunksByEntityEvidence(links, scores, 10);
    const reversed = rankChunksByEntityEvidence(
      [...links].reverse(),
      scores,
      10,
    );

    expect(reversed).toEqual(forward);
  });

  test("breaks exact ties by chunk id, deterministically", () => {
    const links = [link("z", "e1"), link("a", "e2")];
    const scores = new Map([
      ["e1", 0.5],
      ["e2", 0.5],
    ]);

    const ranked = rankChunksByEntityEvidence(links, scores, 10);

    expect(ranked.map((r) => r.chunkId)).toEqual(["a", "z"]);
  });

  test("truncates to the limit, keeping the strongest", () => {
    const links = Array.from({ length: 50 }, (_, i) => link(`c${i}`, `e${i}`));
    const scores = new Map(links.map((l, i) => [l.entityId, (i + 1) / 100]));

    const ranked = rankChunksByEntityEvidence(links, scores, 5);

    expect(ranked).toHaveLength(5);
    expect(ranked[0]?.chunkId).toBe("c49");
  });

  test("returns nothing when the walk scored nothing", () => {
    expect(rankChunksByEntityEvidence([], new Map(), 10)).toEqual([]);
  });

  test("caps candidates well inside the RRF metric horizon", () => {
    expect(GRAPH_CANDIDATE_LIMIT).toBeGreaterThan(10);
    expect(GRAPH_CANDIDATE_LIMIT).toBeLessThanOrEqual(50);
  });
});
