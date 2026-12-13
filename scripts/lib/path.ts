/**
 * Repo path helpers for `scripts/*`.
 */
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** Repo root — `scripts/` (and `scripts/lib/`) sit under it. */
export const repoRoot = resolve(import.meta.dir, "../..");

/**
 * Instance state dir: `$RENKONOS_HOME`, else `~/.renkonos` — the same rule as
 * packages/core settings and uploads, so logs and backups land beside them.
 */
export const renkonosHome = (): string =>
  process.env.RENKONOS_HOME || join(homedir(), ".renkonos");

/** Resolve a path against the repo root. */
export const fromRoot = (...segments: string[]): string =>
  resolve(repoRoot, ...segments);
