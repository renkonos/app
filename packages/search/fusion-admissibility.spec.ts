import { describe, expect, test } from "bun:test";
import { DEFAULT_FUSION } from "@renkonos/core";
import {
  assessFusionAdmissibility,
  branchCeiling,
  inertBranchNotes,
  minAdmissibleWeight,
  vectorScoreAtRank,
} from "./fusion-admissibility";

const defaults = { ...DEFAULT_FUSION, graphResonance: false };

/** HotPotQA per-arm eval config: limit 50, so candidateLimit = limit * 3. */
const EVAL_LIMIT = 50;
const EVAL_CANDIDATE_LIMIT = 150;

describe("rrf bounds", () => {
  test("branch ceiling is the rank-1 weighted term", () => {
    expect(branchCeiling(0.03, 20)).toBeCloseTo(0.03 / 21, 10);
  });

  test("vector score decays with rank", () => {
    expect(vectorScoreAtRank(1, 20, 1)).toBeGreaterThan(
      vectorScoreAtRank(1, 20, 50),
    );
  });

  test("minAdmissibleWeight is the exact crossover point", () => {
    const rrfK = 20;
    const rank = 50;
    const w = minAdmissibleWeight(1, rrfK, rank);
    expect(branchCeiling(w, rrfK)).toBeCloseTo(
      vectorScoreAtRank(1, rrfK, rank),
      10,
    );
  });
});

describe("shipped defaults", () => {
  test("both auxiliary branches are inert at the eval's top-k", () => {
    const assessed = assessFusionAdmissibility(defaults, EVAL_LIMIT);
    expect(assessed.map((a) => a.admissible)).toEqual([false, false]);
  });

  test("graph stays inert even against the vector branch's worst candidate", () => {
    const graph = assessFusionAdmissibility(
      defaults,
      EVAL_CANDIDATE_LIMIT,
    ).find((a) => a.branch === "graph");
    expect(graph?.admissible).toBe(false);
  });

  test("graph weight would need to be an order of magnitude higher", () => {
    const graph = assessFusionAdmissibility(defaults, EVAL_LIMIT).find(
      (a) => a.branch === "graph",
    );
    expect(graph?.minAdmissibleWeight).toBeCloseTo(21 / 70, 6);
    expect(graph?.minAdmissibleWeight).toBeGreaterThan(
      DEFAULT_FUSION.graphWeight * 9,
    );
  });

  test("inert branches produce actionable notes", () => {
    const notes = inertBranchNotes(
      assessFusionAdmissibility(defaults, EVAL_LIMIT),
    );
    expect(notes).toHaveLength(2);
    expect(notes[0]).toContain("INERT");
  });
});

describe("admissible configurations", () => {
  test("a sufficiently weighted branch becomes admissible", () => {
    const tuned = { ...defaults, graphWeight: 0.5 };
    const graph = assessFusionAdmissibility(tuned, EVAL_LIMIT).find(
      (a) => a.branch === "graph",
    );
    expect(graph?.admissible).toBe(true);
  });

  test("weight just above the crossover admits, just below does not", () => {
    const rank = EVAL_LIMIT;
    const crossover = minAdmissibleWeight(
      defaults.vectorWeight,
      defaults.rrfK,
      rank,
    );
    const above = assessFusionAdmissibility(
      { ...defaults, graphWeight: crossover * 1.01 },
      rank,
    ).find((a) => a.branch === "graph");
    const below = assessFusionAdmissibility(
      { ...defaults, graphWeight: crossover * 0.99 },
      rank,
    ).find((a) => a.branch === "graph");
    expect(above?.admissible).toBe(true);
    expect(below?.admissible).toBe(false);
  });

  test("textbook unweighted RRF is admissible for every branch", () => {
    const textbook = {
      rrfK: 60,
      vectorWeight: 1,
      lexicalWeight: 1,
      graphWeight: 1,
      graphResonance: false,
    };
    const assessed = assessFusionAdmissibility(textbook, EVAL_LIMIT);
    expect(assessed.every((a) => a.admissible)).toBe(true);
  });

  test("no auxiliary weight is admissible when the branch is disabled", () => {
    const off = { ...defaults, graphWeight: 0 };
    const graph = assessFusionAdmissibility(off, EVAL_LIMIT).find(
      (a) => a.branch === "graph",
    );
    expect(graph?.admissible).toBe(false);
  });
});
