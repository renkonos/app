import { createHash, timingSafeEqual } from "node:crypto";
import type { McpHttpHandler } from "@modelcontextprotocol/server";
import {
  type ApiKeyScope,
  type CoreEnv,
  getEnv,
  getFallbackCounts,
  logger,
  toLoggableError,
} from "@renkonos/core";
import type { Context, Hono } from "hono";
import { runWithApiKeyScope } from "./api-key-scope.js";
import type { Bindings, Variables } from "./types.js";

type RouteSettings = {
  defaultWorkspaceId: string;
  apiKey?: string;
  allowUnauthenticated: boolean;
};

export interface RecallMCPForRoutes {
  mcpHandler: Pick<McpHttpHandler, "fetch">;
  settings: RouteSettings;
  /**
   * Resolves a presented secret to its issued key's tool scope, or `null` when
   * no live key matches. Optional so a test double (or a stdio-only build) can
   * omit it and keep the legacy single-key behaviour.
   */
  resolveApiKeyScope?: (secret: string) => Promise<ApiKeyScope | null>;
}

const DEFAULT_ALLOWED_ORIGINS = ["http://localhost", "http://127.0.0.1"];
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]", "::1"];

/** Requests per minute per caller against `/mcp`, when unconfigured. */
export const DEFAULT_RATE_LIMIT_RPM = 120;
/** Ceiling on tracked rate-limit buckets before idle ones are pruned. */
const MAX_RATE_LIMIT_BUCKETS = 1024;

const JSON_RPC_INVALID_REQUEST = -32600;

type McpHonoApp = Hono<{ Bindings: Bindings; Variables: Variables }>;
type McpContext = Context<{ Bindings: Bindings; Variables: Variables }>;
type ErrorStatus = 400 | 401 | 403 | 404 | 405 | 429 | 500;

/**
 * Transport-level rejections are returned as JSON-RPC error responses with a
 * null id, per the Streamable HTTP binding. Plain-text bodies read as a
 * non-MCP server to clients that sniff the body to pick a protocol era.
 *
 * Everything rejected here is rejected before the request reaches the MCP
 * handler, which is `Invalid Request` for all of them; the HTTP status carries
 * the distinction.
 */
const rpcError = (c: McpContext, status: ErrorStatus, message: string) =>
  c.json(
    {
      jsonrpc: "2.0",
      id: null,
      error: { code: JSON_RPC_INVALID_REQUEST, message },
    },
    status,
  );

const splitList = (raw: string | undefined): string[] =>
  raw
    ?.split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0) ?? [];

function parseAllowedOrigins(rawOrigins: string | undefined): URL[] {
  const origins = splitList(rawOrigins);
  const configured = origins.length > 0 ? origins : DEFAULT_ALLOWED_ORIGINS;

  return configured.flatMap((origin) => {
    try {
      return [new URL(origin)];
    } catch {
      logger.error({ origin }, "Ignoring invalid MCP allowed origin");
      return [];
    }
  });
}

function matchesAllowedOrigin(origin: string, allowedOrigins: URL[]): boolean {
  let requestOrigin: URL;

  try {
    requestOrigin = new URL(origin);
  } catch {
    return false;
  }

  return allowedOrigins.some((allowedOrigin) =>
    allowedOrigin.protocol !== requestOrigin.protocol ||
    allowedOrigin.hostname !== requestOrigin.hostname
      ? false
      : allowedOrigin.port === "" || allowedOrigin.port === requestOrigin.port,
  );
}

/**
 * The bind, resolved identically everywhere it is read: the entrypoint that
 * binds the socket, and the Host allowlist that keys off whether that bind is
 * loopback. An empty value collapses to the default like an absent one —
 * Compose passes an unset variable through as `""`, and taking that literally
 * would bind loopback while reporting a non-loopback bind, which switches Host
 * validation off exactly where DNS rebinding is reachable.
 */
export const DEFAULT_BIND_HOST = "127.0.0.1";

export const resolveBindHost = (rawBindHost: string | undefined): string =>
  rawBindHost || DEFAULT_BIND_HOST;

const isLoopbackBind = (bindHost: string): boolean =>
  LOOPBACK_HOSTS.includes(bindHost.toLowerCase());

/**
 * Resolves the `Host` allowlist, or `null` when Host validation is off.
 *
 * DNS rebinding needs a browser on the same machine resolving an attacker
 * domain to the server's loopback address, so a loopback bind gets a
 * default-deny list. A non-loopback bind (containers, reverse proxies) sees
 * whatever Host the deployment fronts it with, so it stays unenforced until
 * an operator sets `MCP_ALLOWED_HOSTS`.
 */
export function parseAllowedHosts(
  rawHosts: string | undefined,
  rawBindHost: string | undefined,
): string[] | null {
  const configured = splitList(rawHosts).map((host) => host.toLowerCase());
  if (configured.length > 0) return configured;
  return isLoopbackBind(resolveBindHost(rawBindHost)) ? LOOPBACK_HOSTS : null;
}

export function matchesAllowedHost(
  hostHeader: string,
  allowedHosts: string[],
): boolean {
  const host = hostHeader.toLowerCase();
  const withoutPort = host.replace(/:\d+$/, "");
  return allowedHosts.some(
    (allowed) => allowed === host || allowed === withoutPort,
  );
}

const sha256 = (value: string): Buffer =>
  createHash("sha256").update(value).digest();

/**
 * Constant-time key comparison. Digesting first keeps the comparison length
 * fixed, so neither the key's length nor its matching prefix leaks via timing.
 */
export const apiKeyMatches = (
  provided: string | undefined,
  expected: string,
): boolean =>
  provided !== undefined && timingSafeEqual(sha256(provided), sha256(expected));

type Bucket = { tokens: number; updatedAt: number };

/**
 * Token bucket per caller, refilled continuously at `limitPerMinute`. The spec
 * requires servers to rate limit tool invocations; on Streamable HTTP each
 * JSON-RPC message is its own POST, so limiting requests to `/mcp` limits calls.
 *
 * Returns `null` when the limiter is disabled (`limitPerMinute <= 0`).
 */
export function createRateLimiter(
  limitPerMinute: number,
): ((key: string) => boolean) | null {
  if (limitPerMinute <= 0) return null;

  const buckets = new Map<string, Bucket>();
  const refillPerMs = limitPerMinute / 60_000;

  return (key: string): boolean => {
    const now = Date.now();

    if (buckets.size > MAX_RATE_LIMIT_BUCKETS) {
      // A bucket back at full capacity carries no state worth keeping.
      for (const [bucketKey, bucket] of buckets) {
        const refilled = bucket.tokens + (now - bucket.updatedAt) * refillPerMs;
        if (refilled >= limitPerMinute) buckets.delete(bucketKey);
      }
    }

    const bucket = buckets.get(key) ?? {
      tokens: limitPerMinute,
      updatedAt: now,
    };
    const tokens = Math.min(
      limitPerMinute,
      bucket.tokens + (now - bucket.updatedAt) * refillPerMs,
    );

    if (tokens < 1) {
      buckets.set(key, { tokens, updatedAt: now });
      return false;
    }

    buckets.set(key, { tokens: tokens - 1, updatedAt: now });
    return true;
  };
}

/**
 * The workspace a request is served in.
 *
 * Exported because the v2 handler's server factory resolves it from the raw
 * `Request`, outside this middleware's Hono context. Both paths must agree:
 * a divergence would rate-limit one workspace while serving another. An empty
 * header falls back to the default, same as an absent one.
 */
export const resolveWorkspaceId = (
  headers: Headers,
  defaultWorkspaceId: string,
): string => headers.get("X-Workspace-Id") || defaultWorkspaceId;

/**
 * Callers are separated by workspace and by key fingerprint, so one client
 * burning its budget cannot starve another sharing the deployment.
 */
const rateLimitKey = (c: McpContext): string => {
  const apiKey = c.req.header("X-API-Key");
  const caller = apiKey ? sha256(apiKey).toString("hex").slice(0, 16) : "anon";
  return `${caller}:${c.get("workspaceId")}`;
};

/**
 * Everything the MCP HTTP surface derives from the environment, resolved once.
 *
 * The Hono adapter and our own middleware both police Origin and Host, from
 * the same three variables — reading them twice is how the two ends drift
 * apart. `createHonoApp` resolves this once and hands it to both.
 */
export type McpSecurityConfig = {
  bindHost: string;
  allowedOrigins: URL[];
  /** Hostname projection of `allowedOrigins`, the shape the adapter takes. */
  allowedOriginHostnames: string[];
  /** `null` when Host validation is off — see `parseAllowedHosts`. */
  allowedHosts: string[] | null;
  checkRateLimit: ((key: string) => boolean) | null;
};

type McpSecurityEnv = Pick<
  CoreEnv,
  | "MCP_ALLOWED_HOSTS"
  | "MCP_ALLOWED_ORIGINS"
  | "MCP_BIND_HOST"
  | "MCP_RATE_LIMIT_RPM"
>;

export function resolveSecurityConfig(
  env: McpSecurityEnv = getEnv(),
): McpSecurityConfig {
  const allowedOrigins = parseAllowedOrigins(env.MCP_ALLOWED_ORIGINS);
  return {
    bindHost: resolveBindHost(env.MCP_BIND_HOST),
    allowedOrigins,
    allowedOriginHostnames: allowedOrigins.map((origin) => origin.hostname),
    allowedHosts: parseAllowedHosts(env.MCP_ALLOWED_HOSTS, env.MCP_BIND_HOST),
    checkRateLimit: createRateLimiter(
      env.MCP_RATE_LIMIT_RPM ?? DEFAULT_RATE_LIMIT_RPM,
    ),
  };
}

function registerSecurityMiddleware(
  app: McpHonoApp,
  recall: RecallMCPForRoutes,
  policy: McpSecurityConfig,
): void {
  app.use("*", async (c, next) => {
    const host = c.req.header("Host");
    if (
      policy.allowedHosts &&
      host &&
      !matchesAllowedHost(host, policy.allowedHosts)
    ) {
      return rpcError(c, 403, "Forbidden: Host not allowed");
    }

    const origin = c.req.header("Origin");
    if (origin && !matchesAllowedOrigin(origin, policy.allowedOrigins)) {
      return rpcError(c, 403, "Forbidden: Origin not allowed");
    }

    const auth = await authenticate(c, recall);
    if (auth.outcome === "rejected") {
      return rpcError(c, 401, "Unauthorized");
    }

    c.set(
      "workspaceId",
      resolveWorkspaceId(c.req.raw.headers, recall.settings.defaultWorkspaceId),
    );

    if (
      policy.checkRateLimit &&
      new URL(c.req.url).pathname === "/mcp" &&
      !policy.checkRateLimit(rateLimitKey(c))
    ) {
      c.header("Retry-After", "1");
      return rpcError(c, 429, "Too Many Requests");
    }

    // The scope travels with the request — see `api-key-scope.ts` for why it
    // must not be cached outside this request.
    await runWithApiKeyScope(auth.scope, () => next());
  });
}

type AuthOutcome =
  | { outcome: "rejected" }
  | { outcome: "accepted"; scope?: ApiKeyScope };

/**
 * Two credentials are honoured: the legacy `settings.apiKey` (unrestricted, so
 * existing deployments keep working) and an issued key from the `api_keys`
 * table (restricted to its own tool scope).
 *
 * An instance with neither `settings.apiKey` set nor a matching issued key
 * stays open exactly as it was before scopes existed — a request with no key
 * at all was already accepted there, so rejecting a *wrong* key would only
 * change which unauthenticated callers get in, not whether any do.
 */
async function authenticate(
  c: McpContext,
  recall: RecallMCPForRoutes,
): Promise<AuthOutcome> {
  if (recall.settings.allowUnauthenticated) return { outcome: "accepted" };

  const presented = c.req.header("X-API-Key");
  const legacyKey = recall.settings.apiKey;

  if (legacyKey && apiKeyMatches(presented, legacyKey)) {
    return { outcome: "accepted" };
  }

  const scope = presented
    ? await recall.resolveApiKeyScope?.(presented).catch((error: unknown) => {
        logger.warn(
          { err: toLoggableError(error) },
          "api key lookup failed; falling back to legacy key check",
        );
        return null;
      })
    : null;

  if (scope) return { outcome: "accepted", scope };
  return legacyKey ? { outcome: "rejected" } : { outcome: "accepted" };
}

function registerMcpRoute(app: McpHonoApp, recall: RecallMCPForRoutes): void {
  app.all("/mcp", (c) =>
    recall.mcpHandler.fetch(c.req.raw, {
      parsedBody: c.get("parsedBody"),
    }),
  );
}

function registerHealthRoute(app: McpHonoApp): void {
  app.get("/", (c) =>
    c.json({
      status: "healthy",
      service: "renkonos-mcp",
      workspaceId: c.get("workspaceId"),
      endpoints: {
        mcp: "/mcp",
        metrics: "/metrics",
      },
    }),
  );
}

function registerMetricsRoute(app: McpHonoApp): void {
  app.get("/metrics", (c) => c.json({ fallbacks: getFallbackCounts() }));
}

export function registerRoutes(
  app: McpHonoApp,
  recall: RecallMCPForRoutes,
  policy: McpSecurityConfig = resolveSecurityConfig(),
): void {
  registerSecurityMiddleware(app, recall, policy);
  registerMcpRoute(app, recall);
  registerHealthRoute(app);
  registerMetricsRoute(app);
}
