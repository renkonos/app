import { exec } from "../exec.ts";
import { repoRoot } from "../lib.ts";

export type DbAction = "wipe" | "retype-vectors" | "reembed" | "migrate";

export interface DbOptions {
  action: DbAction;
  /** Required for wipe / retype-vectors (destructive). */
  yes?: boolean;
  workspace?: string;
  force?: boolean;
  batch?: number;
}

export interface DbReport {
  ok: boolean;
  action: DbAction;
  error?: string;
}

const DESTRUCTIVE: ReadonlySet<DbAction> = new Set(["wipe", "retype-vectors"]);

/**
 * Wraps root `db:*` scripts (+ storage migrate). Destructive actions require
 * `--yes` here even when the underlying script is less strict (`wipe`).
 */
export async function dbCommand(opts: DbOptions): Promise<DbReport> {
  if (DESTRUCTIVE.has(opts.action) && !opts.yes) {
    return {
      ok: false,
      action: opts.action,
      error: `\`db ${opts.action}\` is destructive — pass --yes to confirm.`,
    };
  }

  const args = buildArgs(opts);
  const result = await exec(args, { cwd: repoRoot });
  return result.ok
    ? { ok: true, action: opts.action }
    : {
        ok: false,
        action: opts.action,
        error: `db ${opts.action} exited ${result.exitCode}`,
      };
}

function buildArgs(opts: DbOptions): string[] {
  switch (opts.action) {
    case "wipe":
      return ["bun", "run", "db:wipe"];
    case "retype-vectors":
      return ["bun", "run", "db:retype-vectors", "--yes"];
    case "reembed": {
      const args = ["bun", "run", "db:reembed"];
      if (opts.workspace) args.push("--workspace", opts.workspace);
      if (opts.force) args.push("--force");
      if (opts.batch != null) args.push("--batch", String(opts.batch));
      return args;
    }
    case "migrate":
      return ["bun", "run", "packages/storage/scripts/migrate.ts"];
  }
}
