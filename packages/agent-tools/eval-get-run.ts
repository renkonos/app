import { errAsync, okAsync, type ResultAsync } from "@onrails/result";
import { EvalRunPayloadSchema } from "@renkonos/core";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const evalGetRunDescription =
  "Fetch one persisted eval_runs row by id (full payload aggregates + notes). " +
  "Call before concluding on metrics. Read-only.";

export const evalGetRunInput = z.object({
  id: z.uuid().describe("eval_runs.id (dashboard run UUID)"),
});

export type EvalGetRunInput = z.infer<typeof evalGetRunInput>;

export const evalGetRunOutput = z.object({
  id: z.string().uuid(),
  suite: z.string(),
  targetEnv: z.string(),
  runId: z.string(),
  gitSha: z.string().nullable(),
  workspaceTag: z.string().nullable(),
  payload: EvalRunPayloadSchema,
  createdAt: z.string(),
});

export type EvalGetRunOutput = z.infer<typeof evalGetRunOutput>;

export const executeEvalGetRun = (
  args: EvalGetRunInput,
  services: AgentToolServices,
  _ctx: ToolCtx,
): ResultAsync<EvalGetRunOutput, Error> =>
  services.evalRunRepo.getById(args.id).andThen((run) =>
    !run
      ? errAsync(new Error(`Eval run not found: ${args.id}`))
      : okAsync({
          id: run.id,
          suite: run.suite,
          targetEnv: run.targetEnv,
          runId: run.runId,
          gitSha: run.gitSha,
          workspaceTag: run.workspaceTag,
          payload: run.payload,
          createdAt: run.createdAt.toISOString(),
        }),
  );

export const evalGetRun = defineTool({
  name: "eval_get_run",
  description: evalGetRunDescription,
  input: evalGetRunInput,
  output: evalGetRunOutput,
  writes: false,
  mutating: false,
  execute: executeEvalGetRun,
});
