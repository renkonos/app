import { isErr } from "@onrails/result";
import type { EvalRun, RecordedEvalSuite } from "@renkonos/core";
import {
  formatDbEndpoint,
  RECORDED_EVAL_SUITES,
  targetEnvMismatched,
} from "@renkonos/core";
import { EvalRunRepository } from "@renkonos/storage";
import { withCliStorage } from "./with-cli-storage.ts";

export type { RecordedEvalSuite };
export { RECORDED_EVAL_SUITES };

export interface EvalHistoryOptions {
  /** Omit to list newest runs across every recorded suite. */
  suite?: RecordedEvalSuite;
  limit?: number;
}

export interface EvalHistoryReport {
  ok: boolean;
  runs: EvalRun[];
  error?: string;
}

/** Compact one-line identity for a recorded run (list + compare headers). */
export function formatRunLabel(run: EvalRun): string {
  const when = run.createdAt.toISOString().slice(0, 16).replace("T", " ");
  const sha = run.gitSha ?? "no-sha";
  const tag = run.workspaceTag ? ` · ${run.workspaceTag}` : "";
  const endpoint = run.payload.dbEndpoint;
  const where = endpoint ? ` · ${formatDbEndpoint(endpoint)}` : "";
  const mismatch =
    endpoint && targetEnvMismatched(run.targetEnv, endpoint) ? " ⚠" : "";
  const outcome =
    run.payload.kind === "eval-terminal" ? ` · ${run.payload.outcome}` : "";
  return `${run.suite} · ${run.targetEnv}${outcome}${mismatch} · ${when} · ${sha}${tag}${where}`;
}

/**
 * Persisted eval runs, newest first — the raw material behind
 * `renkonos eval-history`'s compare view (and any other reader).
 */
export async function evalHistoryCommand(
  opts: EvalHistoryOptions,
): Promise<EvalHistoryReport> {
  const result = await withCliStorage(async () => {
    const repo = new EvalRunRepository();
    const runsResult = opts.suite
      ? await repo.listBySuite(opts.suite, opts.limit ?? 20)
      : await repo.listRecent(opts.limit ?? 20);
    return isErr(runsResult)
      ? { ok: false as const, runs: [], error: runsResult.error.message }
      : { ok: true as const, runs: runsResult.value };
  });
  return isErr(result)
    ? { ok: false, runs: [], error: result.error.message }
    : result.value;
}
