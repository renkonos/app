import { describe, expect, test } from "bun:test";
import { isOk, okAsync } from "@onrails/result";
import type { EvalRun } from "@renkonos/core";
import { executeEvalCompareRuns } from "./eval-compare-runs";
import { executeEvalGetRun } from "./eval-get-run";
import { executeEvalListRuns } from "./eval-list-runs";
import type { AgentToolServices, ToolCtx } from "./types";

const ctx: ToolCtx = { workspaceId: "ws-1" };

const answersPayload = {
  kind: "hotpot-answers" as const,
  embeddingModel: "bge-m3:latest",
  model: "gemma4:e4b-mlx",
  judgeModel: "gemma4:12b-mlx",
  seed: 42,
  contextTopK: 10,
  questionsTotal: 50,
  questionsScored: 50,
  questionsDropped: 0,
  aggregate: {
    em: 0.4,
    f1: 0.5,
    judgeCorrectness: 0.6,
    faithfulness: 0.8,
  },
};

const makeRun = (overrides: Partial<EvalRun> = {}): EvalRun => ({
  id: "00000000-0000-4000-8000-000000000001",
  suite: "hotpot-answers",
  targetEnv: "dev",
  runId: "2026-08-06T0100Z",
  gitSha: null,
  workspaceTag: null,
  payload: answersPayload,
  createdAt: new Date("2026-08-06T01:00:00.000Z"),
  ...overrides,
});

const servicesWith = (runs: EvalRun[]): AgentToolServices =>
  ({
    evalRunRepo: {
      listRecent: () => okAsync(runs),
      listBySuite: () => okAsync(runs),
      getById: (id: string) => okAsync(runs.find((r) => r.id === id) ?? null),
    },
  }) as unknown as AgentToolServices;

describe("eval tools", () => {
  test("eval_list_runs returns teasers", async () => {
    const result = await executeEvalListRuns(
      { limit: 10 },
      servicesWith([makeRun()]),
      ctx,
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.runs).toHaveLength(1);
    expect(result.value.runs[0]?.teaser).toContain("EM=");
    expect(result.value.runs[0]?.kind).toBe("hotpot-answers");
  });

  test("eval_get_run returns payload", async () => {
    const run = makeRun();
    const result = await executeEvalGetRun(
      { id: run.id },
      servicesWith([run]),
      ctx,
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.payload.kind).toBe("hotpot-answers");
  });

  test("eval_compare_runs reports kind mismatch", async () => {
    const a = makeRun({ id: "00000000-0000-4000-8000-000000000001" });
    const b = makeRun({
      id: "00000000-0000-4000-8000-000000000002",
      payload: {
        kind: "eval-terminal",
        outcome: "failed",
        exitCode: 1,
        errorMessage: "boom",
        logTail: [],
        durationMs: 1,
      },
    });
    const result = await executeEvalCompareRuns(
      { baselineId: a.id, candidateId: b.id },
      servicesWith([a, b]),
      ctx,
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.ok).toBe(false);
    expect(result.value.error).toMatch(/comparable|metrics/i);
  });

  test("eval_compare_runs returns metric deltas for answers", async () => {
    const baseline = makeRun({
      id: "00000000-0000-4000-8000-000000000001",
    });
    const candidate = makeRun({
      id: "00000000-0000-4000-8000-000000000002",
      payload: {
        ...answersPayload,
        aggregate: {
          em: 0.5,
          f1: 0.55,
          judgeCorrectness: 0.7,
          faithfulness: 0.85,
        },
      },
    });
    const result = await executeEvalCompareRuns(
      { baselineId: baseline.id, candidateId: candidate.id },
      servicesWith([baseline, candidate]),
      ctx,
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.ok).toBe(true);
    expect(result.value.metrics).toBeDefined();
    expect(result.value.mismatches).toEqual([]);
  });
});
