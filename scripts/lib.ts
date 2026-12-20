/**
 * Shared helpers for the repo's `scripts/*` — one home for the bits every
 * script was redefining (repo root, terminal colours, `.env` parsing, the
 * env-name CLI arg). Bun-first: `Bun.file` for reads, `node:util` `styleText`
 * for colours (a runtime builtin — no hand-rolled escape codes).
 *
 * Implementation lives under `scripts/lib/`; this file is the stable barrel
 * imported by scripts and re-exported by `@renkonos/cli`.
 */

export {
  CADDY_ADMIN_URL,
  caddyAdminUp,
  resolveCaddyfilePath,
} from "./lib/caddy";
export { cliEnvArg, parseEnv, shellEnvOverrides } from "./lib/env";
export {
  bold,
  cyan,
  dim,
  green,
  magenta,
  paint,
  red,
  yellow,
} from "./lib/paint";
export { fromRoot, renkonosHome, repoRoot } from "./lib/path";
