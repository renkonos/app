import { describe, expect, test } from "bun:test";
import { SettingsSchema } from "@renkonos/core";
import { RecallMCP } from "../server";

interface HealthResponse {
  status: string;
  service: string;
  workspaceId: string;
  endpoints: {
    mcp: string;
  };
}

describe("RenkonOS MCP Server Smoke Test", () => {
  const settings = SettingsSchema.parse({
    apiKey: "test-api-key",
    mcpPort: 4861,
  });

  const mcp = new RecallMCP(settings);
  const app = mcp.createHonoApp();

  test("Server root endpoint responds correctly", async () => {
    const res = await app.request("http://localhost/", {
      headers: { Host: "localhost", "X-API-Key": "test-api-key" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as HealthResponse;
    expect(body.status).toBe("healthy");
    expect(body.service).toBe("renkonos-mcp");
  });

  test("Server exposes the mcp transport", async () => {
    const res = await app.request("http://localhost/", {
      headers: { Host: "localhost", "X-API-Key": "test-api-key" },
    });
    const body = (await res.json()) as HealthResponse;
    expect(body.endpoints.mcp).toBe("/mcp");
  });

  test("Server allows workspace discovery via health tool", async () => {
    const workspaceHeader = "00000000-0000-4000-8000-000000000099";
    const res = await app.request("http://localhost/", {
      headers: {
        Host: "localhost",
        "X-API-Key": "test-api-key",
        "X-Workspace-Id": workspaceHeader,
      },
    });
    const body = (await res.json()) as HealthResponse;
    expect(body.workspaceId).toBe(workspaceHeader);
  });

  test("Server rejects requests without X-API-Key", async () => {
    const res = await app.request("http://localhost/", {
      headers: { Host: "localhost" },
    });
    expect(res.status).toBe(401);
  });

  test("serves the legacy protocol statelessly through the v2 handler", async () => {
    const res = await app.request("http://localhost/mcp", {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        Host: "localhost",
        "X-API-Key": "test-api-key",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          capabilities: {},
          clientInfo: { name: "legacy-smoke", version: "1" },
          protocolVersion: "2025-06-18",
        },
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("mcp-session-id")).toBeNull();
    expect(await res.text()).toContain('"protocolVersion":"2025-06-18"');
  });

  test("serves each request in the workspace its header names", async () => {
    const spied = new RecallMCP(settings);
    const served: string[] = [];
    const build = spied.createServerInstance.bind(spied);
    spied.createServerInstance = (workspaceId: string) => {
      served.push(workspaceId);
      return build(workspaceId);
    };
    const spiedApp = spied.createHonoApp();

    const initialize = (workspaceHeader: string) =>
      spiedApp.request("http://localhost/mcp", {
        method: "POST",
        headers: {
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
          Host: "localhost",
          "X-API-Key": "test-api-key",
          "X-Workspace-Id": workspaceHeader,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            capabilities: {},
            clientInfo: { name: "workspace-smoke", version: "1" },
            protocolVersion: "2025-06-18",
          },
        }),
      });

    const named = "00000000-0000-4000-8000-000000000099";
    expect((await initialize(named)).status).toBe(200);
    // An empty header is not a workspace id; it has to fall back exactly as an
    // absent one does, or the rate limiter and the served instance disagree.
    expect((await initialize("")).status).toBe(200);

    expect(served).toEqual([named, settings.defaultWorkspaceId]);
  });

  test("serves a 2026-07-28 discovery request", async () => {
    const res = await app.request("http://localhost/mcp", {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        Host: "localhost",
        "MCP-Method": "server/discover",
        "MCP-Protocol-Version": "2026-07-28",
        "X-API-Key": "test-api-key",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "probe",
        method: "server/discover",
        params: {
          _meta: {
            "io.modelcontextprotocol/clientCapabilities": {},
            "io.modelcontextprotocol/clientInfo": {
              name: "modern-smoke",
              version: "1",
            },
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          },
        },
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      result: { supportedVersions: string[] };
    };
    expect(body.result.supportedVersions).toContain("2026-07-28");
  });
});
