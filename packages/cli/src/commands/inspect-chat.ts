import { exec } from "../exec.ts";
import { repoRoot } from "../lib.ts";

export interface InspectChatOptions {
  target: string;
  traces?: boolean;
  full?: boolean;
  tail?: number;
  json?: boolean;
  db?: string;
  logs?: boolean;
  logsService?: string;
}

export interface InspectChatReport {
  ok: boolean;
  error?: string;
}

/**
 * Wraps `scripts/inspect-chat.ts` — streams its output (including `--json`)
 * so agents/jq can pipe the conversation dump directly.
 */
export async function inspectChatCommand(
  opts: InspectChatOptions,
): Promise<InspectChatReport> {
  const args = ["bun", "run", "scripts/inspect-chat.ts", opts.target];
  if (opts.traces) args.push("--traces");
  if (opts.full) args.push("--full");
  if (opts.tail != null) args.push("--tail", String(opts.tail));
  if (opts.json) args.push("--json");
  if (opts.db) args.push("--db", opts.db);
  if (opts.logs) args.push("--logs");
  if (opts.logsService) args.push("--logs-service", opts.logsService);

  const result = await exec(args, { cwd: repoRoot });
  return result.ok
    ? { ok: true }
    : {
        ok: false,
        error: `inspect-chat exited ${result.exitCode}`,
      };
}
