import { describe, expect, it } from "bun:test";
import { errAsync, fromSafePromise, okAsync } from "@onrails/result";
import type { AgentToolServices, SharedTool } from "@renkonos/agent-tools";
import { SettingsSchema } from "@renkonos/core";
import type { ToolExecutionContext } from "@tanstack/ai";
import { z } from "zod";
import { wrapSharedTool } from "./tools/wrap-tool";

/** The part of the engine's call context that a tool here reads. */
const callContext = (
  toolCallId: string,
  abortSignal?: AbortSignal,
): ToolExecutionContext => ({
  toolCallId,
  abortSignal,
  emitCustomEvent: () => {},
});

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";

const inputSchema = z.object({ q: z.string() });
const outputSchema = z.object({ echoed: z.string() });

const services = {} as AgentToolServices;

type MakeToolOptions = {
  mutating?: boolean;
  shouldFail?: boolean;
  name?: string;
  inputExamples?: readonly z.input<typeof inputSchema>[];
};

const makeTool = (
  opts: MakeToolOptions,
): SharedTool<typeof inputSchema, typeof outputSchema> => ({
  name: opts.name ?? "test_tool",
  description: "test",
  input: inputSchema,
  output: outputSchema,
  writes: opts.mutating ?? false,
  mutating: opts.mutating ?? false,
  ...(opts.inputExamples ? { inputExamples: opts.inputExamples } : {}),
  execute: (args) =>
    opts.shouldFail ? errAsync(new Error("boom")) : okAsync({ echoed: args.q }),
});

const ctx = (settings = SettingsSchema.parse({})) => ({
  workspaceId: TEST_WORKSPACE_ID,
  settings,
  services,
  mutationGate: { retrievalSeen: false },
});

describe("wrapSharedTool", () => {
  it("forwards args through Zod and returns the executor's output on success", async () => {
    const tool = wrapSharedTool(makeTool({ mutating: false }), ctx());

    if (typeof tool.execute !== "function") {
      throw new Error("expected an executable tool");
    }

    const out = await tool.execute({ q: "hi" }, callContext("call-1"));
    expect(out).toEqual({ echoed: "hi" });
  });

  it("re-throws executor errors so the engine reports a failed call", async () => {
    const tool = wrapSharedTool(makeTool({ shouldFail: true }), ctx());

    if (typeof tool.execute !== "function") {
      throw new Error("expected an executable tool");
    }

    await expect(
      tool.execute({ q: "hi" }, callContext("call-2")),
    ).rejects.toThrow("boom");
  });

  it("asks for approval only for mutating tools, and only while confirmMutations is on", () => {
    const off = SettingsSchema.parse({ agent: { confirmMutations: false } });
    const needsApproval = (mutating: boolean, settings?: typeof off) =>
      wrapSharedTool(makeTool({ mutating }), ctx(settings)).needsApproval;
    expect(needsApproval(false)).toBe(false);
    expect(needsApproval(true)).toBe(true);
    expect(needsApproval(true, off)).toBe(false);
  });

  it("arms the retrieval gate from a read's `writes` flag, whatever the tool is called", async () => {
    const gate = { retrievalSeen: false };
    // Deliberately a name no allowlist ever knew about — this is the bug the
    // flag-based gate fixes (`memory_search` was missing from the old set).
    const tool = wrapSharedTool(
      makeTool({ mutating: false, name: "memory_search" }),
      { ...ctx(), mutationGate: gate },
    );

    if (typeof tool.execute !== "function") {
      throw new Error("expected an executable tool");
    }

    await tool.execute({ q: "hi" }, callContext("call-4"));
    expect(gate.retrievalSeen).toBe(true);
  });

  it("does not arm the gate when the read fails — no content was returned", async () => {
    const gate = { retrievalSeen: false };
    const tool = wrapSharedTool(
      makeTool({ mutating: false, shouldFail: true }),
      { ...ctx(), mutationGate: gate },
    );

    if (typeof tool.execute !== "function") {
      throw new Error("expected an executable tool");
    }

    await expect(
      tool.execute({ q: "hi" }, callContext("call-5")),
    ).rejects.toThrow("boom");
    expect(gate.retrievalSeen).toBe(false);
  });

  it("passes a deadline signal so a hung executor can't pin the turn open", async () => {
    const settings = SettingsSchema.parse({ agent: { toolTimeoutMs: 20 } });
    const seen: { aborted?: boolean } = {};
    const hanging: SharedTool<typeof inputSchema, typeof outputSchema> = {
      ...makeTool({ mutating: false }),
      execute: (_args, _services, toolCtx) =>
        fromSafePromise(
          (async () => {
            await Bun.sleep(200);
            seen.aborted = toolCtx.signal?.aborted;
            return { echoed: "late" };
          })(),
        ),
    };
    const tool = wrapSharedTool(hanging, ctx(settings));

    if (typeof tool.execute !== "function") {
      throw new Error("expected an executable tool");
    }

    await tool.execute({ q: "hi" }, callContext("call-6"));
    // The executor sees the deadline fire; honouring it is each executor's job.
    expect(seen.aborted).toBe(true);
  });

  it("uses a tool's own timeoutMs in place of the global deadline", async () => {
    const settings = SettingsSchema.parse({ agent: { toolTimeoutMs: 20 } });
    const seen: { aborted?: boolean } = {};
    const slowButAllowed: SharedTool<typeof inputSchema, typeof outputSchema> =
      {
        ...makeTool({ mutating: false }),
        timeoutMs: 5_000,
        execute: (_args, _services, toolCtx) =>
          fromSafePromise(
            (async () => {
              await Bun.sleep(60);
              seen.aborted = toolCtx.signal?.aborted;
              return { echoed: "in time" };
            })(),
          ),
      };
    const tool = wrapSharedTool(slowButAllowed, ctx(settings));

    if (typeof tool.execute !== "function") {
      throw new Error("expected an executable tool");
    }

    await tool.execute({ q: "hi" }, callContext("call-7"));
    expect(seen.aborted).toBe(false);
  });

  it("blocks mutating tools after retrieval in the same turn", async () => {
    const gate = { retrievalSeen: true };
    const tool = wrapSharedTool(makeTool({ mutating: true }), {
      ...ctx(),
      mutationGate: gate,
    });

    if (typeof tool.execute !== "function") {
      throw new Error("expected an executable tool");
    }

    await expect(
      tool.execute({ q: "hi" }, callContext("call-3")),
    ).rejects.toThrow("blocked");
  });

  it("writes the input examples into the description", () => {
    const described = (inputExamples?: MakeToolOptions["inputExamples"]) =>
      wrapSharedTool(makeTool({ inputExamples }), ctx()).description;
    expect(described([{ q: "hello" }, { q: "world" }])).toBe(
      'test\n\nInput Examples:\n{"q":"hello"}\n{"q":"world"}',
    );
    expect(described()).toBe("test");
  });
});
