/**
 * Local stack lifecycle (`renkonos install|update|dashboard|mcp|db upgrade`):
 * thin verbs over `scripts/service.ts` and `scripts/pg-upgrade.ts`, which stay
 * the single source of truth. Every call runs from the repo root.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { exec } from "../exec.ts";
import { repoRoot } from "../lib.ts";

/** The eval harness lives in packages/e2e, which the public export omits. */
export const hasEvalHarness = (): boolean =>
  existsSync(join(repoRoot, "packages/e2e"));

export const INSTALL_ACTIONS = [
  "apply",
  "start",
  "stop",
  "restart",
  "status",
  "remove",
] as const;
export type InstallAction = (typeof INSTALL_ACTIONS)[number];

export const isInstallAction = (value: string): value is InstallAction =>
  INSTALL_ACTIONS.some((action) => action === value);

export type InstallOptions = {
  readonly action: InstallAction;
  readonly services: readonly string[];
  readonly noBuild?: boolean;
};

export type UpdateOptions = {
  /** Print the plan only. */
  readonly check?: boolean;
  /** Skip `git pull`; deploy the checkout as it is. */
  readonly noPull?: boolean;
};

export type StackReport = {
  readonly ok: boolean;
  readonly error?: string;
};

const SERVICE_SCRIPT = "scripts/service.ts";

/** Our verbs -> `scripts/service.ts` subcommands. */
const SERVICE_VERB: Readonly<Record<InstallAction, string>> = {
  apply: "install",
  start: "start",
  stop: "stop",
  restart: "restart",
  status: "status",
  remove: "uninstall",
};

/** Pure: the `scripts/service.ts` argv for an install action. */
export const installArgs = (opts: InstallOptions): string[] => [
  "bun",
  "run",
  SERVICE_SCRIPT,
  SERVICE_VERB[opts.action],
  ...(opts.noBuild && opts.action === "apply" ? ["--no-build"] : []),
  // install/uninstall/status always cover every service.
  ...(["start", "stop", "restart"].includes(opts.action) ? opts.services : []),
];

/** Pure: `update` maps onto service.ts `update` (pull + sync) or `sync`. */
export const updateArgs = (opts: UpdateOptions): string[] => [
  "bun",
  "run",
  SERVICE_SCRIPT,
  opts.noPull ? "sync" : "update",
  ...(opts.check ? ["--dry-run"] : []),
];

const run = async (
  argv: readonly string[],
  label: string,
): Promise<StackReport> => {
  const result = await exec([...argv], { cwd: repoRoot });
  return result.ok
    ? { ok: true }
    : { ok: false, error: `${label} exited ${result.exitCode}` };
};

/** `apply` also links the CLI; that lives in service.ts so every path gets it. */
export const installCommand = (opts: InstallOptions): Promise<StackReport> =>
  run(installArgs(opts), `install ${opts.action}`);

export const updateCommand = (opts: UpdateOptions): Promise<StackReport> =>
  run(updateArgs(opts), "update");

export const dbUpgradeCommand = (): Promise<StackReport> =>
  run(["bun", "run", "scripts/pg-upgrade.ts", "upgrade"], "db upgrade");

const LOCAL_DASHBOARD = "http://127.0.0.1:4860";

/**
 * Pure: `renkonos init` records the Caddy hostname first in
 * RENKONOS_ALLOWED_HOSTS; without one, the dashboard is plain loopback.
 */
export const dashboardUrl = (allowedHosts: string | undefined): string => {
  const host = allowedHosts
    ?.split(",")
    .map((h) => h.trim())
    .find(Boolean);
  return host ? `https://${host}` : LOCAL_DASHBOARD;
};

export async function dashboardCommand(
  printOnly: boolean,
): Promise<StackReport> {
  const url = dashboardUrl(process.env.RENKONOS_ALLOWED_HOSTS);
  console.log(url);
  if (printOnly) return { ok: true };
  const opener = process.platform === "darwin" ? "open" : "xdg-open";
  return run([opener, url], opener);
}

/** stdio MCP: stdin/stdout belong to the client, so inherit all three. */
export async function mcpCommand(): Promise<number> {
  const proc = Bun.spawn(["bun", "run", "apps/mcp-server/index.ts"], {
    cwd: repoRoot,
    stdio: ["inherit", "inherit", "inherit"],
  });
  return proc.exited;
}
