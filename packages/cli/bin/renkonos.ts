#!/usr/bin/env -S bun --no-env-file
import { resolve } from "node:path";

const args = process.argv.slice(2);
const REPO_ROOT = resolve(import.meta.dir, "../../..");
const CHILD_MARKER = "RENKONOS_CLI_ROOTED";

/**
 * Bun loads `.env` from the cwd before any code runs, and the scripts resolve
 * paths from the cwd. The shebang disables that load, so a stray `.env` in the
 * caller's directory never leaks in. Then re-exec once from the repo root,
 * where Bun loads the renkonos `.env`. Shell exports still win, as in-repo.
 */
const reexecFromRoot = async (): Promise<number> => {
  const proc = Bun.spawn([process.execPath, import.meta.path, ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, [CHILD_MARKER]: "1" },
    stdio: ["inherit", "inherit", "inherit"],
  });
  return proc.exited;
};

const main = async (): Promise<void> => {
  const { runCli } = await import("../src/cli.ts");
  if (args.length > 0) {
    await runCli(process.argv);
    return;
  }
  if (process.stdout.isTTY) {
    const { runTui } = await import("../src/tui.ts");
    await runTui();
    return;
  }
  console.error(
    "Usage: renkonos <command> [flags]  (run with no args on a TTY for the interactive menu)",
  );
  console.error("Run `renkonos --help` for the command list.");
  process.exitCode = 1;
};

if (process.env[CHILD_MARKER]) {
  await main();
} else {
  process.exitCode = await reexecFromRoot();
}
