import type {
  EvalSuite,
  EvalTargetEnv,
  EvalTerminalPayload,
} from "@renkonos/core";
import {
  formatDbEndpoint,
  isErr,
  parseDbEndpoint,
  resolveEvalRowIdFromEnv,
  targetEnvMismatched,
} from "@renkonos/core";
import { EvalRunRepository } from "@renkonos/storage";

const resolveEvalTargetEnv = (): EvalTargetEnv =>
  process.env.EVAL_TARGET_ENV === "prod" ? "prod" : "dev";

export type RecordTerminalEvalRunInput = {
  suite: EvalSuite;
  outcome: "failed" | "canceled";
  exitCode: number | null;
  errorMessage: string | null;
  logTail?: string[];
  durationMs?: number | null;
  /** Provenance / human-facing run folder id. */
  runId?: string;
  gitSha?: string | null;
  workspaceTag?: string | null;
  id?: string;
  targetEnv?: EvalTargetEnv;
  /** The caller already accepted a targetEnv/DATABASE_URL mismatch. */
  forceTargetEnv?: boolean;
};

/**
 * Persist a forensic `eval-terminal` row when a suite exits non-zero or is
 * interrupted.
 */
export async function recordTerminalEvalRun(
  input: RecordTerminalEvalRunInput,
): Promise<void> {
  const targetEnv = input.targetEnv ?? resolveEvalTargetEnv();
  const dbEndpoint = parseDbEndpoint(process.env.DATABASE_URL ?? "");
  if (
    dbEndpoint &&
    targetEnvMismatched(targetEnv, dbEndpoint) &&
    !input.forceTargetEnv &&
    process.env.EVAL_FORCE_TARGET_ENV !== "1"
  ) {
    console.error(
      `[eval:${input.suite}] refusing to record terminal row: targetEnv=${targetEnv} disagrees with DATABASE_URL (${formatDbEndpoint(dbEndpoint)}).`,
    );
    return;
  }

  const rowId = input.id ?? resolveEvalRowIdFromEnv();
  const payload: EvalTerminalPayload = {
    kind: "eval-terminal",
    outcome: input.outcome,
    exitCode: input.exitCode,
    errorMessage: input.errorMessage,
    logTail: input.logTail ?? [],
    durationMs: input.durationMs ?? null,
    ...(dbEndpoint ? { dbEndpoint } : {}),
  };

  const inserted = await new EvalRunRepository().insert({
    ...(rowId ? { id: rowId } : {}),
    suite: input.suite,
    targetEnv,
    runId: input.runId ?? rowId ?? crypto.randomUUID(),
    gitSha: input.gitSha ?? null,
    workspaceTag:
      input.workspaceTag ?? process.env.HOTPOT_WORKSPACE_TAG ?? null,
    payload,
  });
  if (isErr(inserted)) {
    console.error(
      `[eval:${input.suite}] failed to record terminal eval run:`,
      inserted.error,
    );
  }
}
