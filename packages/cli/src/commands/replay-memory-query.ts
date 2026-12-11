import { exec } from "../exec.ts";
import { repoRoot } from "../lib.ts";

export interface ReplayMemoryQueryOptions {
  workspaceId: string;
  /** Sandbox `code` snippet (positional). Omit when using `--file` or stdin. */
  code?: string;
  file?: string;
  timeoutMs?: number;
  db?: string;
}

export interface ReplayMemoryQueryReport {
  ok: boolean;
  error?: string;
}

/**
 * Wraps `scripts/replay-memory-query.ts` — re-runs a `memory_query` sandbox
 * snippet against real data without a chat turn.
 */
export async function replayMemoryQueryCommand(
  opts: ReplayMemoryQueryOptions,
): Promise<ReplayMemoryQueryReport> {
  const args = [
    "bun",
    "run",
    "scripts/replay-memory-query.ts",
    "--workspace",
    opts.workspaceId,
  ];
  if (opts.file) args.push("--file", opts.file);
  if (opts.timeoutMs != null) args.push("--timeout", String(opts.timeoutMs));
  if (opts.db) args.push("--db", opts.db);
  if (opts.code) args.push(opts.code);

  const result = await exec(args, { cwd: repoRoot });
  return result.ok
    ? { ok: true }
    : {
        ok: false,
        error: `replay-memory-query exited ${result.exitCode}`,
      };
}
