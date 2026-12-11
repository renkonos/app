import type { ResultAsync } from "@onrails/result";
import { buildEvalComparison, type EvalRun } from "@renkonos/core";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const evalCompareRunsDescription =
  "Compare two persisted eval runs (metric deltas + setup mismatches). " +
  "Refuse to invent numbers — call this (or eval_get_run) first. Read-only.";

export const evalCompareRunsInput = z.object({
  baselineId: z.uuid().describe("Prior / control run id"),
  candidateId: z.uuid().describe("New / candidate run id"),
});

export type EvalCompareRunsInput = z.infer<typeof evalCompareRunsInput>;

export const evalCompareRunsOutput = z.object({
  ok: z.boolean(),
  error: z.string().optional(),
  mismatches: z.array(z.string()).optional(),
  arms: z.array(z.unknown()).optional(),
  metrics: z.array(z.unknown()).optional(),
  baseline: z
    .object({
      id: z.string().uuid(),
      suite: z.string(),
      runId: z.string(),
      kind: z.string(),
      createdAt: z.string(),
    })
    .optional(),
  candidate: z
    .object({
      id: z.string().uuid(),
      suite: z.string(),
      runId: z.string(),
      kind: z.string(),
      createdAt: z.string(),
    })
    .optional(),
});

export type EvalCompareRunsOutput = z.infer<typeof evalCompareRunsOutput>;

const compareLoadedRuns = (
  baseline: EvalRun,
  candidate: EvalRun,
): EvalCompareRunsOutput => {
  const comparison = buildEvalComparison(baseline, candidate);
  if ("error" in comparison) {
    return { ok: false, error: comparison.error };
  }
  return {
    ok: true,
    mismatches: comparison.mismatches,
    ...(comparison.arms ? { arms: comparison.arms } : {}),
    ...(comparison.metrics ? { metrics: comparison.metrics } : {}),
    baseline: {
      id: baseline.id,
      suite: baseline.suite,
      runId: baseline.runId,
      kind: baseline.payload.kind,
      createdAt: baseline.createdAt.toISOString(),
    },
    candidate: {
      id: candidate.id,
      suite: candidate.suite,
      runId: candidate.runId,
      kind: candidate.payload.kind,
      createdAt: candidate.createdAt.toISOString(),
    },
  };
};

export const executeEvalCompareRuns = (
  args: EvalCompareRunsInput,
  services: AgentToolServices,
  _ctx: ToolCtx,
): ResultAsync<EvalCompareRunsOutput, Error> =>
  services.evalRunRepo.getById(args.baselineId).andThen((baseline) =>
    services.evalRunRepo.getById(args.candidateId).map((candidate) =>
      !baseline || !candidate
        ? {
            ok: false,
            error: "One or both runs were not found.",
          }
        : compareLoadedRuns(baseline, candidate),
    ),
  );

export const evalCompareRuns = defineTool({
  name: "eval_compare_runs",
  description: evalCompareRunsDescription,
  input: evalCompareRunsInput,
  output: evalCompareRunsOutput,
  writes: false,
  mutating: false,
  execute: executeEvalCompareRuns,
});
