/**
 * Repo path helpers for `scripts/*`.
 */
import { resolve } from "node:path";

/** Repo root — `scripts/` (and `scripts/lib/`) sit under it. */
export const repoRoot = resolve(import.meta.dir, "../..");

/** Resolve a path against the repo root. */
export const fromRoot = (...segments: string[]): string =>
  resolve(repoRoot, ...segments);
