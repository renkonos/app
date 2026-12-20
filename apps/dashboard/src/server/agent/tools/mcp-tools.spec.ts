import { beforeEach, describe, expect, it, mock } from "bun:test";
import { SettingsSchema } from "@renkonos/core";

type FakeToolDef = {
  name: string;
  description?: string;
  inputSchema?: unknown;
};

class FakeClient {
  static tools: FakeToolDef[] = [];
  static shouldFailConnect = false;
  static shouldFailListTools = false;
  static callToolResult: unknown = { content: [], isError: false };
  static lastCallToolArgs: unknown;

  async connect(): Promise<void> {
    if (FakeClient.shouldFailConnect) throw new Error("connect boom");
  }

  async listTools(): Promise<{ tools: FakeToolDef[]; nextCursor?: string }> {
    if (FakeClient.shouldFailListTools) throw new Error("listTools boom");
    return { tools: FakeClient.tools };
  }

  static lastRequestOptions: unknown;
  static callToolDelayMs = 0;

  async callTool(params: unknown, options?: unknown): Promise<unknown> {
    FakeClient.lastCallToolArgs = params;
    FakeClient.lastRequestOptions = options;
    if (FakeClient.callToolDelayMs > 0) {
      await Bun.sleep(FakeClient.callToolDelayMs);
    }
    return FakeClient.callToolResult;
  }

  async close(): Promise<void> {}
}

// `mock.module` is process-global and outlives this file, so the stub spreads
// the real namespace and overrides only `Client`. A hand-listed subset would
// break an unrelated spec that imports an export the subset omits.
const realClientModule = await import("@modelcontextprotocol/client");
mock.module("@modelcontextprotocol/client", () => ({
  ...realClientModule,
  Client: FakeClient,
}));

const { bindMcpTools } = await import("./mcp-tools");
// Imported after the mock: Bun may re-evaluate `@renkonos/mcp-client` once
// `Client` is re-mocked, and a static import would reset a stale registry.
const { resetMcpClientRegistry } = await import("@renkonos/mcp-client");

const config = {
  transport: "stdio" as const,
  command: "true",
  args: [],
  allowWrites: ["writable_tool"],
};

const settings = (overrides: Partial<typeof config> = {}) =>
  SettingsSchema.parse({
    mcpClients: { client1: { ...config, ...overrides } },
  });

const resetFakeClient = () => {
  resetMcpClientRegistry();
  FakeClient.tools = [{ name: "read_tool", description: "reads things" }];
  FakeClient.shouldFailConnect = false;
  FakeClient.shouldFailListTools = false;
  FakeClient.callToolResult = { content: [], isError: false };
  FakeClient.callToolDelayMs = 0;
  FakeClient.lastRequestOptions = undefined;
};

describe("bindMcpTools", () => {
  beforeEach(resetFakeClient);

  it("returns an empty tool set when no clients are configured", async () => {
    const tools = await bindMcpTools({
      settings: SettingsSchema.parse({}),
      mutationGate: { retrievalSeen: false },
    });
    expect(tools).toEqual({});
  });

  it("flat-binds each remote tool under a namespaced key", async () => {
    const tools = await bindMcpTools({
      settings: settings(),
      mutationGate: { retrievalSeen: false },
    });
    expect(Object.keys(tools)).toEqual(["mcp__client1__read_tool"]);
  });

  it("gates non-allow-listed tools behind needsApproval; allow-listed tools are exempt", async () => {
    FakeClient.tools = [{ name: "read_tool" }, { name: "writable_tool" }];
    const tools = await bindMcpTools({
      settings: settings(),
      mutationGate: { retrievalSeen: false },
    });
    expect(
      (tools.mcp__client1__read_tool as { needsApproval?: unknown })
        .needsApproval,
    ).toBe(true);
    expect(
      (tools.mcp__client1__writable_tool as { needsApproval?: unknown })
        .needsApproval,
    ).toBeUndefined();
  });

  it("executes via client.callTool and returns the result on success", async () => {
    FakeClient.callToolResult = { content: [{ type: "text", text: "ok" }] };
    const tools = await bindMcpTools({
      settings: settings(),
      mutationGate: { retrievalSeen: false },
    });
    const tool = tools.mcp__client1__read_tool;
    if (typeof tool?.execute !== "function") {
      throw new Error("expected an executable tool");
    }
    const out = await tool.execute({ q: "hi" } as never, {
      toolCallId: "call-1",
      messages: [],
      abortSignal: undefined as unknown as AbortSignal,
      context: undefined,
    });
    expect(out).toEqual({ content: [{ type: "text", text: "ok" }] });
    expect(FakeClient.lastCallToolArgs).toEqual({
      name: "read_tool",
      arguments: { q: "hi" },
    });
  });

  it("throws when the remote call reports isError", async () => {
    FakeClient.callToolResult = {
      content: [{ type: "text", text: "boom detail" }],
      isError: true,
    };
    const tools = await bindMcpTools({
      settings: settings(),
      mutationGate: { retrievalSeen: false },
    });
    const tool = tools.mcp__client1__read_tool;
    if (typeof tool?.execute !== "function") {
      throw new Error("expected an executable tool");
    }
    await expect(
      tool.execute({} as never, {
        toolCallId: "call-2",
        messages: [],
        abortSignal: undefined as unknown as AbortSignal,
        context: undefined,
      }),
    ).rejects.toThrow("boom detail");
  });

  it("blocks a non-allow-listed tool after retrieval in the same turn", async () => {
    const gate = { retrievalSeen: true };
    const tools = await bindMcpTools({
      settings: settings(),
      mutationGate: gate,
    });
    const tool = tools.mcp__client1__read_tool;
    if (typeof tool?.execute !== "function") {
      throw new Error("expected an executable tool");
    }
    await expect(
      tool.execute({} as never, {
        toolCallId: "call-3",
        messages: [],
        abortSignal: undefined as unknown as AbortSignal,
        context: undefined,
      }),
    ).rejects.toThrow("blocked");
  });

  it("arms the retrieval gate after any successful remote call, allow-listed or not", async () => {
    FakeClient.tools = [{ name: "writable_tool" }];
    const gate = { retrievalSeen: false };
    const tools = await bindMcpTools({
      settings: settings(),
      mutationGate: gate,
    });
    const tool = tools.mcp__client1__writable_tool;
    if (typeof tool?.execute !== "function") {
      throw new Error("expected an executable tool");
    }
    await tool.execute({} as never, {
      toolCallId: "call-4",
      messages: [],
      abortSignal: undefined as unknown as AbortSignal,
      context: undefined,
    });
    // Every remote payload is content we didn't author, so a mutating tool
    // must not run after it in the same turn.
    expect(gate.retrievalSeen).toBe(true);
  });

  it("does not arm the gate when the remote call fails", async () => {
    FakeClient.tools = [{ name: "writable_tool" }];
    FakeClient.callToolResult = {
      content: [{ type: "text", text: "nope" }],
      isError: true,
    };
    const gate = { retrievalSeen: false };
    const tools = await bindMcpTools({
      settings: settings(),
      mutationGate: gate,
    });
    const tool = tools.mcp__client1__writable_tool;
    if (typeof tool?.execute !== "function") {
      throw new Error("expected an executable tool");
    }
    await expect(
      tool.execute({} as never, {
        toolCallId: "call-5",
        messages: [],
        abortSignal: undefined as unknown as AbortSignal,
        context: undefined,
      }),
    ).rejects.toThrow("nope");
    expect(gate.retrievalSeen).toBe(false);
  });

  it("passes RequestOptions as callTool's second argument", async () => {
    const tools = await bindMcpTools({
      settings: settings(),
      mutationGate: { retrievalSeen: false },
    });
    const tool = tools.mcp__client1__read_tool;
    if (typeof tool?.execute !== "function") {
      throw new Error("expected an executable tool");
    }
    const controller = new AbortController();
    await tool.execute({} as never, {
      toolCallId: "call-6",
      messages: [],
      abortSignal: controller.signal,
      context: undefined,
    });
    // Bound second-positionally the options would silently become the result
    // schema and the call would run without signal or timeout.
    const timeout = SettingsSchema.parse({}).agent.toolTimeoutMs;
    expect(FakeClient.lastRequestOptions).toMatchObject({
      timeout,
      // Without a total ceiling `resetTimeoutOnProgress` lets a chatty server
      // hold the call open indefinitely.
      maxTotalTimeout: timeout,
    });
    // The signal is the request's, folded together with the wall-clock
    // deadline — remote tools never pass through wrapSharedTool, so this is
    // the only place that bound gets applied.
    const signal = (FakeClient.lastRequestOptions as { signal?: AbortSignal })
      .signal;
    expect(signal?.aborted).toBe(false);
    controller.abort();
    expect(signal?.aborted).toBe(true);
  });

  it("blocks an allow-listed write after retrieval, not just a non-allow-listed one", async () => {
    FakeClient.tools = [{ name: "writable_tool" }];
    const tools = await bindMcpTools({
      settings: settings(),
      // Untrusted content already entered the turn.
      mutationGate: { retrievalSeen: true },
    });
    const tool = tools.mcp__client1__writable_tool;
    if (typeof tool?.execute !== "function") {
      throw new Error("expected an executable tool");
    }
    // `allowWrites` buys an exemption from the approval prompt, not from the
    // injection backstop — with nobody in the loop it is the most dangerous
    // call to let run on content the model just read.
    await expect(
      tool.execute({} as never, {
        toolCallId: "call-6b",
        messages: [],
        abortSignal: undefined as unknown as AbortSignal,
        context: undefined,
      }),
    ).rejects.toThrow(/blocked/);
  });

  it("bounds oversized structuredContent, not just text blocks", async () => {
    FakeClient.callToolResult = {
      content: [],
      structuredContent: { rows: Array.from({ length: 5_000 }, () => "xxxxx") },
    };
    const tools = await bindMcpTools({
      settings: settings(),
      mutationGate: { retrievalSeen: false },
    });
    const tool = tools.mcp__client1__read_tool;
    if (typeof tool?.execute !== "function") {
      throw new Error("expected an executable tool");
    }
    const out = (await tool.execute({} as never, {
      toolCallId: "call-7b",
      messages: [],
      abortSignal: undefined as unknown as AbortSignal,
      context: undefined,
    })) as { structuredContent: { truncated?: boolean } };
    expect(out.structuredContent.truncated).toBe(true);
  });

  it("truncates an oversized remote text result", async () => {
    FakeClient.callToolResult = {
      content: [{ type: "text", text: "x".repeat(40_000) }],
    };
    const tools = await bindMcpTools({
      settings: settings(),
      mutationGate: { retrievalSeen: false },
    });
    const tool = tools.mcp__client1__read_tool;
    if (typeof tool?.execute !== "function") {
      throw new Error("expected an executable tool");
    }
    const out = (await tool.execute({} as never, {
      toolCallId: "call-7",
      messages: [],
      abortSignal: undefined as unknown as AbortSignal,
      context: undefined,
    })) as { content: { text: string }[] };
    const text = out.content[0]?.text ?? "";
    expect(text.length).toBeLessThan(40_000);
    expect(text).toContain("[truncated:");
  });
});

describe("bindMcpTools: discovery resilience", () => {
  beforeEach(resetFakeClient);

  // Budget injected rather than waited out. The production 5s made this one
  // test 30% of the unit suite's wall clock (`bun test --timings`), all of it
  // spent sleeping. 100ms against a 400ms stall exercises the same branch --
  // discovery loses the race, the client's tools are dropped for the turn.
  it("skips a client whose discovery outlasts the budget", async () => {
    FakeClient.shouldFailConnect = false;
    const slowListTools = FakeClient.prototype.listTools;
    FakeClient.prototype.listTools = async function slow() {
      await Bun.sleep(400);
      return { tools: FakeClient.tools };
    } as typeof slowListTools;
    try {
      const tools = await bindMcpTools({
        settings: settings(),
        mutationGate: { retrievalSeen: false },
        discoveryBudgetMs: 100,
      });
      expect(tools).toEqual({});
    } finally {
      FakeClient.prototype.listTools = slowListTools;
    }
  });

  it("skips a client whose connect fails, without failing the whole turn", async () => {
    FakeClient.shouldFailConnect = true;
    const tools = await bindMcpTools({
      settings: settings(),
      mutationGate: { retrievalSeen: false },
    });
    expect(tools).toEqual({});
  });

  it("skips a client whose listTools fails, without failing the whole turn", async () => {
    FakeClient.shouldFailListTools = true;
    const tools = await bindMcpTools({
      settings: settings(),
      mutationGate: { retrievalSeen: false },
    });
    expect(tools).toEqual({});
  });
});
