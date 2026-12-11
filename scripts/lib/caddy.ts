/**
 * Where `renkonos init` writes its Caddy site blocks, and how to tell whether
 * Caddy is serving them — shared by the wizard and `bun run doctor`.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Caddy's admin API; `caddy trust` and `caddy reload` both talk to it. */
export const CADDY_ADMIN_URL = "http://localhost:2019";

/** Homebrew's Caddyfile (what `brew services` runs), else `$RENKONOS_HOME`. */
export function resolveCaddyfilePath(renkonosHome?: string): string {
  if (existsSync("/opt/homebrew/etc")) return "/opt/homebrew/etc/Caddyfile";
  if (existsSync("/usr/local/etc")) return "/usr/local/etc/Caddyfile";
  return join(renkonosHome || join(homedir(), ".renkonos"), "Caddyfile");
}

/** True when Caddy's admin API answers — i.e. Caddy is up with a valid config. */
export const caddyAdminUp = (): Promise<boolean> =>
  fetch(`${CADDY_ADMIN_URL}/config/`, {
    signal: AbortSignal.timeout(1000),
  }).then(
    (res) => res.ok,
    () => false,
  );
