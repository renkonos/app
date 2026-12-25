import { describe, expect, test } from "bun:test";
import { okAsync } from "@onrails/result";
import { DEFAULT_WORKSPACE_ID, SettingsSchema } from "@renkonos/core";
import { z } from "zod";
import {
  NON_STDIO_ALLOW_UNAUTH_WARNING,
  NON_STDIO_API_KEY_ERROR,
  startMcpServer,
} from "./index";
import { type MCPServices, RecallMCP } from "./server";

describe("RecallMCP server", () => {
  const settings = SettingsSchema.parse({});

  test("initializes with correct metadata", () => {
    const recallMcp = new RecallMCP(settings);
    const server = recallMcp.createServerInstance(DEFAULT_WORKSPACE_ID);

    expect(server.server).toBeDefined();

    const underlying = server.server as unknown as Record<string, unknown>;

    const serverInfo = underlying._serverInfo as {
      name: string;
      version: string;
    };
    expect(serverInfo.name).toBe("renkonos");
    expect(serverInfo.version).toBe("0.10.0"); // x-release-please-version

    const mcp = server as unknown as {
      _registeredTools: Record<string, unknown>;
    };
    const toolNames = Object.keys(mcp._registeredTools).sort();
    expect(toolNames).toEqual([
      "artifact_aggregate",
      "artifact_extract_graph",
      "artifact_forget",
      "artifact_get",
      "artifact_get_chunks",
      "artifact_ingest",
      "artifact_ingest_git_repo",
      "artifact_ingest_repo",
      "artifact_ingest_web",
      "artifact_list",
      "artifact_patch",
      "artifact_search",
      "artifact_update",
      "artifact_upsert",
      "artifact_window",
      "browser_run",
      "eval_compare_runs",
      "eval_get_run",
      "eval_list_runs",
      "extract",
      "graph_add_observations",
      "graph_feedback",
      "graph_forget_entity",
      "graph_forget_relation",
      "graph_get_evidence",
      "graph_get_neighborhood",
      "graph_merge_entities",
      "graph_search",
      "graph_suggest_merges",
      "graph_update_relation",
      "health_check",
      "memory_describe",
      "memory_query",
      "memory_remember",
      "memory_search",
      "web_fetch",
      "web_search",
      "workspace_create",
      "workspace_drift",
      "workspace_forget",
      "workspace_list",
      "workspace_update",
    ]);
  });

  test("allows registering custom tools", () => {
    const recallMcp = new RecallMCP(settings);
    recallMcp.registerTool("test_tool", "A test tool", z.object({}), {
      handler: async () => ({ content: [] }),
    });
    expect(recallMcp.tools.has("test_tool")).toBe(true);
  });

  test("registers default tools", () => {
    const recallMcp = new RecallMCP(settings);
    expect(recallMcp.tools.has("health_check")).toBe(true);
    expect(recallMcp.tools.has("artifact_ingest")).toBe(true);
  });

  test("requires an API key for non-stdio transports by default", async () => {
    const errors: string[] = [];
    const exitCodes: number[] = [];

    const result = await startMcpServer({
      env: { TRANSPORT: "sse" },
      loader: { load: () => okAsync(SettingsSchema.parse({})) },
      createRecallMCP: () => {
        throw new Error("createRecallMCP should not be called");
      },
      error: (...args) => errors.push(args.map(String).join(" ")),
      exit: (code) => {
        exitCodes.push(code);
      },
      onSignal: () => {},
    });

    expect(result).toEqual({ started: false, transport: "sse" });
    expect(exitCodes).toEqual([1]);
    expect(errors).toContain(NON_STDIO_API_KEY_ERROR);
  });

  test("allows unauthenticated non-stdio transport only with an explicit warning", async () => {
    const warnings: string[] = [];
    let served = false;

    const result = await startMcpServer({
      env: {
        TRANSPORT: "sse",
        RENKONOS_ALLOW_UNAUTH: "1",
      },
      loader: { load: () => okAsync(SettingsSchema.parse({})) },
      bootstrapServices: async () =>
        ({
          inference: { verifyAvailability: () => okAsync(undefined) },
        }) as unknown as MCPServices,
      createRecallMCP: () => ({
        createHonoApp: () => ({
          fetch: async (_request: Request) => new Response("ok"),
        }),
        runStdio: () => okAsync(undefined),
      }),
      error: () => {},
      warn: (...args) => warnings.push(args.map(String).join(" ")),
      serve: () => {
        served = true;
        return {} as ReturnType<typeof Bun.serve>;
      },
      onSignal: () => {},
    });

    expect(result).toEqual({ started: true, transport: "sse" });
    expect(served).toBe(true);
    expect(warnings).toEqual([NON_STDIO_ALLOW_UNAUTH_WARNING]);
  });
});
