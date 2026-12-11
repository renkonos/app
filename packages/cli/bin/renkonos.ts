#!/usr/bin/env bun
import { runCli } from "../src/cli.ts";
import { runTui } from "../src/tui.ts";

const args = process.argv.slice(2);

if (args.length > 0) {
  await runCli(process.argv);
} else if (process.stdout.isTTY) {
  await runTui();
} else {
  console.error(
    "Usage: renkonos <command> [flags]  (run with no args on a TTY for the interactive menu)",
  );
  console.error(
    "Commands: doctor, deploy, status, logs, up, down, build, backup, push, restore-check, prune, test, eval, trace, inspect-chat, replay-memory-query, db",
  );
  process.exitCode = 1;
}
