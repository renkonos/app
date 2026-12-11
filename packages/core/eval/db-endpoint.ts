import { z } from "zod";

/**
 * Non-secret slice of DATABASE_URL — enough to audit "labeled prod, wrote to
 * localhost" after the fact without storing credentials.
 */
export const DbEndpointSchema = z.object({
  host: z.string().min(1),
  port: z.number().int().positive(),
  database: z.string().min(1),
  /** Heuristic local-stack guess — never used to *set* targetEnv. */
  local: z.boolean(),
});
export type DbEndpoint = z.infer<typeof DbEndpointSchema>;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0"]);

/** Docker-compose service hostnames commonly used on a laptop Tilt stack. */
const LOCAL_SERVICE_HOSTS = new Set(["postgres", "db", "renkonos-postgres"]);

/**
 * Best-effort "is this the laptop/Tilt Postgres?" — used only for warnings.
 * Never invents targetEnv from the URL (see EvalTargetEnvSchema).
 */
export function isLocalDbHost(host: string, port: number): boolean {
  const h = host.toLowerCase();
  if (LOOPBACK_HOSTS.has(h)) return true;
  if (h.endsWith(".local")) return true;
  // Tilt's published port is 5433; compose service name + that port ≈ local.
  if (LOCAL_SERVICE_HOSTS.has(h) && (port === 5432 || port === 5433)) {
    return true;
  }
  return false;
}

/** Parse a Postgres URL into a credential-free endpoint fingerprint. */
export function parseDbEndpoint(databaseUrl: string): DbEndpoint | null {
  const trimmed = databaseUrl.trim();
  if (!trimmed) return null;
  try {
    // URL() needs a WHATWG scheme; postgres:// is fine in Bun/Node modern URL.
    const u = new URL(trimmed);
    const host = u.hostname;
    if (!host) return null;
    const port = u.port ? Number(u.port) : 5432;
    if (!Number.isFinite(port)) return null;
    const database =
      u.pathname.replace(/^\//, "").split("/")[0]?.split("?")[0] || "postgres";
    return {
      host,
      port,
      database,
      local: isLocalDbHost(host, port),
    };
  } catch {
    return null;
  }
}

export const formatDbEndpoint = (endpoint: DbEndpoint): string =>
  `${endpoint.host}:${endpoint.port}/${endpoint.database}`;

/**
 * Warnings when the explicit targetEnv label disagrees with the URL shape.
 * Empty = no reason to distrust the label from the host alone.
 */
export function targetEnvAlignmentWarnings(
  targetEnv: "dev" | "prod",
  endpoint: DbEndpoint,
): string[] {
  const where = formatDbEndpoint(endpoint);
  if (targetEnv === "prod" && endpoint.local) {
    return [
      `targetEnv=prod but DATABASE_URL looks local (${where}) — row will be labeled prod while writing to this host`,
    ];
  }
  if (targetEnv === "dev" && !endpoint.local) {
    return [
      `targetEnv=dev but DATABASE_URL looks remote (${where}) — confirm this is intentional before writing eval rows`,
    ];
  }
  return [];
}

export const targetEnvMismatched = (
  targetEnv: "dev" | "prod",
  endpoint: DbEndpoint,
): boolean => targetEnvAlignmentWarnings(targetEnv, endpoint).length > 0;
