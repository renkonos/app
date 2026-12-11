import { describe, expect, test } from "bun:test";
import type { EvalRunDto } from "~/server/services";
import {
  getEvalRunMetricPills,
  getEvalRunModelTags,
  getEvalRunScope,
} from "./eval-format";

describe("getEvalRunMetricPills", () => {
  test("extracts recall, MRR, and arm count for hotpot-per-arm", () => {
    const payload: EvalRunDto["payload"] = {
      kind: "hotpot-per-arm",
      embeddingModel: "text-embedding-3-small",
      completionModel: "gpt-4o-mini",
      searchLimit: 10,
      corpusSize: 500,
      questionsTotal: 100,
      questionsIngested: 100,
      questionsDropped: 0,
      rerankerConfigured: false,
      notes: [],
      arms: [
        {
          arm: "vector",
          status: "scored",
          scored: 100,
          aggregate: {
            recallAt2: 0.75,
            recallAt5: 0.85,
            recallAt10: 0.9,
            ndcgAt10: 0.8,
            mrr: 0.7,
            map: 0.65,
          },
        },
        {
          arm: "hybrid",
          status: "scored",
          scored: 100,
          aggregate: {
            recallAt2: 0.842,
            recallAt5: 0.91,
            recallAt10: 0.95,
            ndcgAt10: 0.88,
            mrr: 0.78,
            map: 0.72,
          },
        },
      ],
    };

    const pills = getEvalRunMetricPills(payload);
    expect(pills).toEqual([
      { label: "hybrid R@2", value: "84.2%", highlight: true },
      { label: "R@5", value: "91.0%" },
      { label: "MRR", value: "0.78" },
      { label: "arms", value: "2" },
    ]);
  });

  test("extracts EM and F1 for hotpot-answers", () => {
    const payload: EvalRunDto["payload"] = {
      kind: "hotpot-answers",
      embeddingModel: "bge-small-en-v1.5",
      model: "gpt-4o-mini",
      judgeModel: "gpt-4o",
      seed: 42,
      contextTopK: 5,
      questionsTotal: 100,
      questionsScored: 100,
      questionsDropped: 0,
      aggregate: {
        em: 0.725,
        f1: 0.81,
        judgeCorrectness: 0.885,
      },
    };

    const pills = getEvalRunMetricPills(payload);
    expect(pills).toEqual([
      { label: "EM", value: "72.5%", highlight: true },
      { label: "F1", value: "81.0%", highlight: true },
      { label: "Judge", value: "88.5%" },
    ]);
  });

  test("extracts outcome for eval-terminal", () => {
    const payload: EvalRunDto["payload"] = {
      kind: "eval-terminal",
      outcome: "failed",
      exitCode: 1,
      errorMessage: "Ollama connection refused",
      logTail: [],
      durationMs: 5000,
    };

    const pills = getEvalRunMetricPills(payload);
    expect(pills).toEqual([
      { label: "outcome", value: "failed", highlight: true },
      { label: "exitCode", value: "1" },
    ]);
  });
});

describe("getEvalRunModelTags", () => {
  test("formats embedding and completion model tags for hotpot-per-arm", () => {
    const payload: EvalRunDto["payload"] = {
      kind: "hotpot-per-arm",
      embeddingModel: "bge-small",
      completionModel: "gpt-4o-mini",
      searchLimit: 10,
      corpusSize: 100,
      questionsTotal: 50,
      questionsIngested: 50,
      questionsDropped: 0,
      rerankerConfigured: false,
      notes: [],
      arms: [],
    };

    expect(getEvalRunModelTags(payload)).toEqual([
      "embed: bge-small",
      "llm: gpt-4o-mini",
    ]);
  });
});

describe("getEvalRunScope", () => {
  test("formats corpus size and questions total for hotpot-per-arm", () => {
    const payload: EvalRunDto["payload"] = {
      kind: "hotpot-per-arm",
      embeddingModel: "bge-small",
      completionModel: "gpt-4o-mini",
      searchLimit: 10,
      corpusSize: 500,
      questionsTotal: 100,
      questionsIngested: 100,
      questionsDropped: 0,
      rerankerConfigured: false,
      notes: [],
      arms: [],
    };

    expect(getEvalRunScope(payload)).toBe("500 docs · 100 q");
  });

  test("returns error message for eval-terminal", () => {
    const payload: EvalRunDto["payload"] = {
      kind: "eval-terminal",
      outcome: "failed",
      exitCode: 1,
      errorMessage: "Timeout",
      logTail: [],
      durationMs: 1000,
    };

    expect(getEvalRunScope(payload)).toBe("Error: Timeout");
  });
});
