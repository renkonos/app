import { describe, expect, it } from "bun:test";
import type { McpHttpHandler } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import {
  apiKeyMatches,
  createRateLimiter,
  DEFAULT_BIND_HOST,
  matchesAllowedHost,
  parseAllowedHosts,
  type RecallMCPForRoutes,
  registerRoutes,
  resolveBindHost,
  resolveSecurityConfig,
} from "./routes.js";
import type { Bindings, Variables } from "./types.js";

type JsonRpcErrorBody = {
  jsonrpc: string;
  id: null;
  error: { code: number; message: string };
};

const WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
const API_KEY = "test-api-key";

const fakeMcpHandler = (): Pick<McpHttpHandler, "fetch"> => ({
  fetch: async () =>
    new Response(JSON.stringify({ handled: true }), {
      headers: { "Content-Type": "application/json" },
    }),
});

function buildApp(overrides: Partial<RecallMCPForRoutes> = {}) {
  const recall: RecallMCPForRoutes = {
    mcpHandler: fakeMcpHandler(),
    settings: {
      defaultWorkspaceId: WORKSPACE_ID,
      apiKey: API_KEY,
      allowUnauthenticated: false,
    },
    ...overrides,
  };
  const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
  registerRoutes(app, recall);
  return { app, recall };
}

const authed = (extra: Record<string, string> = {}) => ({
  "X-API-Key": API_KEY,
  ...extra,
});

describe("apiKeyMatches", () => {
  it("accepts the configured key", () => {
    expect(apiKeyMatches(API_KEY, API_KEY)).toBe(true);
  });

  it.each([
    ["a wrong key of equal length", "test-api-keY"],
    ["a shorter key", "test"],
    ["a longer key", `${API_KEY}-extra`],
    ["an empty key", ""],
  ])("rejects %s", (_label, provided) => {
    expect(apiKeyMatches(provided, API_KEY)).toBe(false);
  });

  it("rejects a missing header", () => {
    expect(apiKeyMatches(undefined, API_KEY)).toBe(false);
  });
});

describe("resolveBindHost", () => {
  it.each([undefined, ""])("collapses %p to the default bind", (raw) => {
    expect(resolveBindHost(raw)).toBe(DEFAULT_BIND_HOST);
  });

  it("keeps a configured bind", () => {
    expect(resolveBindHost("0.0.0.0")).toBe("0.0.0.0");
  });
});

describe("resolveSecurityConfig", () => {
  it("derives the adapter's origin hostnames from the same allowlist", () => {
    const config = resolveSecurityConfig({
      MCP_ALLOWED_ORIGINS: "https://mcp.example.com:8443",
    });

    expect(config.allowedOriginHostnames).toEqual(["mcp.example.com"]);
    expect(config.allowedOrigins[0]?.port).toBe("8443");
  });

  it("treats an empty bind host as loopback, so Host validation stays on", () => {
    // Compose passes an unset variable through as "". Read literally, that is
    // a non-loopback bind, which switches Host validation off on the one bind
    // where DNS rebinding is reachable.
    const config = resolveSecurityConfig({ MCP_BIND_HOST: "" });

    expect(config.bindHost).toBe(DEFAULT_BIND_HOST);
    expect(config.allowedHosts).toContain("localhost");
  });
});

describe("parseAllowedHosts", () => {
  it("defaults to loopback hosts when bound to loopback", () => {
    expect(parseAllowedHosts(undefined, undefined)).toContain("127.0.0.1");
    expect(parseAllowedHosts(undefined, "127.0.0.1")).toContain("localhost");
  });

  it("leaves Host validation off for a non-loopback bind", () => {
    expect(parseAllowedHosts(undefined, "0.0.0.0")).toBeNull();
  });

  it("uses the configured allowlist regardless of bind host", () => {
    expect(parseAllowedHosts("Recall.Local, mcp.internal", "0.0.0.0")).toEqual([
      "recall.local",
      "mcp.internal",
    ]);
  });
});

describe("matchesAllowedHost", () => {
  it.each([
    ["localhost:4861", true],
    ["LOCALHOST", true],
    ["127.0.0.1:4861", true],
    ["[::1]:4861", true],
    ["evil.example.com", false],
    ["localhost.evil.example.com", false],
  ])("matches %s -> %s", (host, expected) => {
    expect(matchesAllowedHost(host, ["localhost", "127.0.0.1", "[::1]"])).toBe(
      expected,
    );
  });
});

describe("createRateLimiter", () => {
  it("is disabled at a non-positive limit", () => {
    expect(createRateLimiter(0)).toBeNull();
    expect(createRateLimiter(-1)).toBeNull();
  });

  it("allows a full bucket then refuses the overflow", () => {
    const check = createRateLimiter(3);
    if (!check) throw new Error("limiter should be enabled");

    expect([check("a"), check("a"), check("a")]).toEqual([true, true, true]);
    expect(check("a")).toBe(false);
  });

  it("keys buckets independently per caller", () => {
    const check = createRateLimiter(1);
    if (!check) throw new Error("limiter should be enabled");

    expect(check("a")).toBe(true);
    expect(check("a")).toBe(false);
    expect(check("b")).toBe(true);
  });
});

describe("issued API keys", () => {
  const scope = {
    keyId: "11111111-1111-4111-8111-111111111111",
    name: "read-only",
    allowedTools: ["artifact_search"],
  };

  it("accepts an issued key even when it isn't the configured one", async () => {
    const { app } = buildApp({
      resolveApiKeyScope: async (secret) =>
        secret === "rk_issued" ? scope : null,
    });

    const res = await app.request("http://localhost/", {
      headers: { "X-API-Key": "rk_issued" },
    });
    expect(res.status).toBe(200);
  });

  it("rejects a key that matches neither the configured nor an issued one", async () => {
    const { app } = buildApp({ resolveApiKeyScope: async () => null });

    const res = await app.request("http://localhost/", {
      headers: { "X-API-Key": "rk_revoked" },
    });
    expect(res.status).toBe(401);
  });

  it("still accepts the configured key without consulting issued keys", async () => {
    let lookups = 0;
    const { app } = buildApp({
      resolveApiKeyScope: async () => {
        lookups += 1;
        return null;
      },
    });

    const res = await app.request("http://localhost/", { headers: authed() });
    expect(res.status).toBe(200);
    expect(lookups).toBe(0);
  });

  it("does not reject on a key lookup failure when a configured key exists", async () => {
    const { app } = buildApp({
      resolveApiKeyScope: async () => {
        throw new Error("database down");
      },
    });

    const res = await app.request("http://localhost/", {
      headers: { "X-API-Key": "rk_issued" },
    });
    expect(res.status).toBe(401);
  });
});

describe("MCP route security", () => {
  it("rejects a missing API key with a JSON-RPC error body", async () => {
    const { app } = buildApp();
    const res = await app.request("http://localhost/");

    expect(res.status).toBe(401);
    const body = (await res.json()) as JsonRpcErrorBody;
    expect(body.jsonrpc).toBe("2.0");
    expect(body.error.message).toBe("Unauthorized");
  });

  it("rejects a disallowed Origin on the health route too", async () => {
    const { app } = buildApp();
    const res = await app.request("http://localhost/", {
      headers: authed({ Origin: "http://evil.example.com" }),
    });

    expect(res.status).toBe(403);
    const body = (await res.json()) as JsonRpcErrorBody;
    expect(body.error.message).toBe("Forbidden: Origin not allowed");
  });

  it("rejects a disallowed Host", async () => {
    const { app } = buildApp();
    const res = await app.request("http://localhost/", {
      headers: authed({ Host: "evil.example.com" }),
    });

    expect(res.status).toBe(403);
    const body = (await res.json()) as JsonRpcErrorBody;
    expect(body.error.message).toBe("Forbidden: Host not allowed");
  });
});

describe("/mcp handler routing", () => {
  it("delegates protocol requests to the v2 handler", async () => {
    let calls = 0;
    const { app } = buildApp({
      mcpHandler: {
        fetch: async () => {
          calls += 1;
          return new Response("handled", { status: 202 });
        },
      },
    });

    const res = await app.request("http://localhost/mcp", {
      method: "POST",
      headers: authed({ "mcp-session-id": "legacy-header-is-forwarded" }),
      body: JSON.stringify({ jsonrpc: "2.0", method: "ping", id: 1 }),
    });

    expect(res.status).toBe(202);
    expect(calls).toBe(1);
  });

  it("lets the v2 handler own session and method compatibility", async () => {
    const { app } = buildApp({ mcpHandler: fakeMcpHandler() });
    const res = await app.request("http://localhost/mcp", {
      method: "GET",
      headers: authed(),
    });

    expect(res.status).toBe(200);
  });

  it("answers 429 once the caller's budget is spent", async () => {
    const previous = process.env.MCP_RATE_LIMIT_RPM;
    process.env.MCP_RATE_LIMIT_RPM = "1";
    try {
      const { app } = buildApp();
      const send = () =>
        app.request("http://localhost/mcp", {
          method: "GET",
          headers: authed(),
        });

      // The limiter runs ahead of the v2 handler, so the first call succeeds.
      expect((await send()).status).toBe(200);

      const limited = await send();
      expect(limited.status).toBe(429);
      expect(limited.headers.get("Retry-After")).toBe("1");
      const body = (await limited.json()) as JsonRpcErrorBody;
      expect(body.error.message).toBe("Too Many Requests");
    } finally {
      process.env.MCP_RATE_LIMIT_RPM = previous;
    }
  });
});
