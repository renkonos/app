import type { ResultAsync } from "@onrails/result";
import {
  type EvalRun,
  EvalSuiteSchema,
  summarizeEvalRunTeaser,
} from "@renkonos/core";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const evalListRunsDescription =
  "List recent persisted eval runs (HotPot / LongMemEval / terminal), newest " +
  "first. Use before compare to pick baseline and candidate ids. Read-only.";

export const evalListRunsInput = z.object({
  suite: EvalSuiteSchema.optional().describe(
    "Filter to one suite (e.g. hotpot-answers). Omit for all suites.",
  ),
  limit: z
    .number()
    .int()
    .positive()
    .max(100)
    .optional()
    .describe("Max rows (default 20)."),
});

export type EvalListRunsInput = z.infer<typeof evalListRunsInput>;

const EvalRunSummarySchema = z.object({
  id: z.string().uuid(),
  suite: z.string(),
  targetEnv: z.string(),
  runId: z.string(),
  kind: z.string(),
  teaser: z.string(),
  createdAt: z.string(),
});

export const evalListRunsOutput = z.object({
  runs: z.array(EvalRunSummarySchema),
});

export type EvalListRunsOutput = z.infer<typeof evalListRunsOutput>;

const toSummary = (run: EvalRun) => ({
  id: run.id,
  suite: run.suite,
  targetEnv: run.targetEnv,
  runId: run.runId,
  kind: run.payload.kind,
  teaser: summarizeEvalRunTeaser(run.payload),
  createdAt: run.createdAt.toISOString(),
});

export const executeEvalListRuns = (
  args: EvalListRunsInput,
  services: AgentToolServices,
  _ctx: ToolCtx,
): ResultAsync<EvalListRunsOutput, Error> => {
  const limit = args.limit ?? 20;
  const listed = args.suite
    ? services.evalRunRepo.listBySuite(args.suite, limit)
    : services.evalRunRepo.listRecent(limit);
  return listed.map((runs) => ({ runs: runs.map(toSummary) }));
};

export const evalListRuns = defineTool({
  name: "eval_list_runs",
  description: evalListRunsDescription,
  input: evalListRunsInput,
  output: evalListRunsOutput,
  writes: false,
  mutating: false,
  execute: executeEvalListRuns,
});
