import { describe, expect, test } from "bun:test";
import {
  buildEvalComparison,
  compareHotpotAnswerRuns,
  compareHotpotRuns,
  compareLongmemevalRuns,
  describeHotpotRunMismatches,
  EvalRunPayloadSchema,
  type HotpotAnswersPayload,
  type HotpotPerArmPayload,
  type LongmemevalPayload,
} from "./run";

const aggregate = (recallAt2: number) => ({
  recallAt2,
  recallAt5: recallAt2,
  recallAt10: recallAt2,
  ndcgAt10: recallAt2,
  mrr: recallAt2,
  map: recallAt2,
});

const basePayload = (
  overrides: Partial<HotpotPerArmPayload> = {},
): HotpotPerArmPayload => ({
  kind: "hotpot-per-arm",
  embeddingModel: "nomic-embed-text:latest",
  completionModel: "qwen3.6:35b-a3b-mtp-q4_K_M",
  searchLimit: 10,
  corpusSize: 100,
  questionsTotal: 50,
  questionsIngested: 50,
  questionsDropped: 0,
  rerankerConfigured: false,
  notes: [],
  arms: [],
  ...overrides,
});

describe("compareHotpotRuns", () => {
  test("computes a positive delta when an arm improves", () => {
    const baseline = basePayload({
      arms: [
        {
          arm: "vector",
          status: "scored",
          scored: 50,
          aggregate: aggregate(0.4),
        },
      ],
    });
    const candidate = basePayload({
      arms: [
        {
          arm: "vector",
          status: "scored",
          scored: 50,
          aggregate: aggregate(0.6),
        },
      ],
    });

    const [comparison] = compareHotpotRuns(baseline, candidate);
    expect(comparison?.arm).toBe("vector");
    expect(comparison?.baselineStatus).toBe("scored");
    expect(comparison?.candidateStatus).toBe("scored");
    const recallDelta = comparison?.metrics?.find(
      (m) => m.metric === "recallAt2",
    );
    expect(recallDelta?.baseline).toBeCloseTo(0.4);
    expect(recallDelta?.candidate).toBeCloseTo(0.6);
    expect(recallDelta?.delta).toBeCloseTo(0.2);
  });

  test("omits metrics when an arm was skipped in one of the runs", () => {
    const baseline = basePayload({
      arms: [
        {
          arm: "graph",
          status: "skipped",
          reason: "extraction disabled",
          scored: 0,
          aggregate: aggregate(0),
        },
      ],
    });
    const candidate = basePayload({
      arms: [
        {
          arm: "graph",
          status: "scored",
          scored: 50,
          aggregate: aggregate(0.5),
        },
      ],
    });

    const [comparison] = compareHotpotRuns(baseline, candidate);
    expect(comparison?.baselineStatus).toBe("skipped");
    expect(comparison?.candidateStatus).toBe("scored");
    expect(comparison?.metrics).toBeUndefined();
  });

  test("marks an arm missing when it's absent from a run entirely", () => {
    const baseline = basePayload({ arms: [] });
    const candidate = basePayload({
      arms: [
        {
          arm: "hybrid",
          status: "scored",
          scored: 50,
          aggregate: aggregate(0.7),
        },
      ],
    });

    const [comparison] = compareHotpotRuns(baseline, candidate);
    expect(comparison?.arm).toBe("hybrid");
    expect(comparison?.baselineStatus).toBe("missing");
    expect(comparison?.candidateStatus).toBe("scored");
    expect(comparison?.metrics).toBeUndefined();
  });

  test("unions arms across both runs without duplicates", () => {
    const baseline = basePayload({
      arms: [
        {
          arm: "lexical",
          status: "scored",
          scored: 50,
          aggregate: aggregate(0.3),
        },
      ],
    });
    const candidate = basePayload({
      arms: [
        {
          arm: "vector",
          status: "scored",
          scored: 50,
          aggregate: aggregate(0.5),
        },
      ],
    });

    const comparisons = compareHotpotRuns(baseline, candidate);
    expect(comparisons).toHaveLength(2);
    expect(comparisons.map((c) => c.arm).sort()).toEqual(["lexical", "vector"]);
  });
});

describe("describeHotpotRunMismatches", () => {
  test("returns empty when setup matches", () => {
    expect(describeHotpotRunMismatches(basePayload(), basePayload())).toEqual(
      [],
    );
  });

  test("flags reranker drift only when both runs recorded the model", () => {
    const base = basePayload({ rerankerModel: "bge-reranker-base" });
    const next = basePayload({ rerankerModel: "bge-reranker-v2-m3" });
    expect(describeHotpotRunMismatches(base, next)).toEqual([
      "rerankerModel: bge-reranker-base → bge-reranker-v2-m3",
    ]);
    expect(describeHotpotRunMismatches(basePayload(), next)).toEqual([]);
  });

  test("flags embedding and completion model drift", () => {
    const mismatches = describeHotpotRunMismatches(
      basePayload(),
      basePayload({
        embeddingModel: "embeddinggemma:300m",
        completionModel: "other-model",
      }),
    );
    expect(mismatches).toEqual([
      "embeddingModel: nomic-embed-text:latest → embeddinggemma:300m",
      "completionModel: qwen3.6:35b-a3b-mtp-q4_K_M → other-model",
    ]);
  });

  test("flags fusion weight drift", () => {
    const mismatches = describeHotpotRunMismatches(
      basePayload({
        fusion: {
          rrfK: 60,
          vectorWeight: 1,
          lexicalWeight: 1,
          graphWeight: 1,
          graphResonance: false,
        },
      }),
      basePayload({
        fusion: {
          rrfK: 60,
          vectorWeight: 2,
          lexicalWeight: 1,
          graphWeight: 0,
          graphResonance: true,
        },
      }),
    );
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0]).toContain("fusion:");
    expect(mismatches[0]).toContain("v=1");
    expect(mismatches[0]).toContain("v=2");
  });
});

const answersPayload = (
  overrides: Partial<HotpotAnswersPayload> = {},
): HotpotAnswersPayload => ({
  kind: "hotpot-answers",
  embeddingModel: "nomic-embed-text:latest",
  model: "qwen",
  judgeModel: "judge",
  seed: 42,
  contextTopK: 8,
  questionsTotal: 50,
  questionsScored: 50,
  questionsDropped: 0,
  aggregate: { em: 0.4, f1: 0.5, judgeCorrectness: 0.6, faithfulness: 0.7 },
  ...overrides,
});

describe("compareHotpotAnswerRuns", () => {
  test("deltas answer aggregates", () => {
    const deltas = compareHotpotAnswerRuns(
      answersPayload(),
      answersPayload({
        aggregate: {
          em: 0.5,
          f1: 0.5,
          judgeCorrectness: 0.6,
          faithfulness: 0.7,
        },
      }),
    );
    const em = deltas.find((d) => d.metric === "em");
    expect(em?.delta).toBeCloseTo(0.1);
  });
});

describe("compareLongmemevalRuns", () => {
  test("compares matching arms", () => {
    const base: LongmemevalPayload = {
      kind: "longmemeval",
      variant: "s",
      embeddingModel: "nomic-embed-text:latest",
      model: "qwen",
      judgeModel: "judge",
      seed: 42,
      contextTopK: 8,
      questionsTotal: 50,
      notes: [],
      arms: [
        {
          arm: "asOf",
          aggregate: {
            scored: 50,
            em: 0.2,
            f1: 0.3,
            judgeCorrectness: 0.4,
          },
          byQuestionType: {},
        },
      ],
    };
    const cand: LongmemevalPayload = {
      ...base,
      arms: [
        {
          arm: "asOf",
          aggregate: {
            scored: 50,
            em: 0.2,
            f1: 0.3,
            judgeCorrectness: 0.55,
          },
          byQuestionType: {},
        },
      ],
    };
    const [row] = compareLongmemevalRuns(base, cand);
    expect(
      row?.metrics?.find((m) => m.metric === "judgeCorrectness")?.delta,
    ).toBeCloseTo(0.15);
  });
});

describe("buildEvalComparison", () => {
  test("rejects mixed payload kinds", () => {
    const baseline = {
      id: "00000000-0000-4000-8000-000000000001",
      suite: "hotpot-answers" as const,
      targetEnv: "dev" as const,
      runId: "a",
      gitSha: null,
      workspaceTag: null,
      payload: {
        kind: "hotpot-answers" as const,
        embeddingModel: "bge-m3",
        model: "m",
        judgeModel: "j",
        seed: 1,
        contextTopK: 10,
        questionsTotal: 1,
        questionsScored: 1,
        questionsDropped: 0,
        aggregate: {
          em: 0.1,
          f1: 0.2,
          judgeCorrectness: 0.3,
          faithfulness: 0.4,
        },
      },
      createdAt: new Date(),
    };
    const candidate = {
      ...baseline,
      id: "00000000-0000-4000-8000-000000000002",
      payload: {
        kind: "eval-terminal" as const,
        outcome: "failed" as const,
        exitCode: 1,
        errorMessage: "x",
        logTail: [],
        durationMs: null,
      },
    };
    expect(buildEvalComparison(baseline, candidate)).toEqual({
      error: "Selected runs aren't comparable (different payload kinds).",
    });
  });
});

describe("EvalTerminalPayload", () => {
  test("parses a failed forensic row", () => {
    const parsed = EvalRunPayloadSchema.parse({
      kind: "eval-terminal",
      outcome: "failed",
      exitCode: 1,
      errorMessage: "eval:hotpot exited 1",
      logTail: ["env FOO=bar", "eval:hotpot exited 1"],
      durationMs: 12_000,
    });
    expect(parsed.kind).toBe("eval-terminal");
    if (parsed.kind === "eval-terminal") {
      expect(parsed.outcome).toBe("failed");
      expect(parsed.logTail).toHaveLength(2);
    }
  });
});
