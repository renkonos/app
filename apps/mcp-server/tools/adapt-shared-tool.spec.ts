import { describe, expect, it } from "bun:test";
import { errAsync, okAsync } from "@onrails/result";
import {
  type AgentToolServices,
  defineTool,
  type ToolCtx,
  type ToolProgress,
} from "@renkonos/agent-tools";
import { z } from "zod";
import { adaptSharedTool } from "./default-tools";

const WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
const services = {} as AgentToolServices;

const output = z.object({ count: z.number(), label: z.string() });

const buildTool = (
  execute: (args: unknown, s: AgentToolServices, ctx: ToolCtx) => unknown,
) =>
  defineTool({
    name: "probe",
    description: "A probe tool",
    input: z.object({}),
    output,
    writes: false,
    mutating: false,
    execute: execute as never,
  });

describe("adaptSharedTool", () => {
  it("returns structured content alongside the JSON text mirror", async () => {
    const payload = { count: 2, label: "ok" };
    const handler = adaptSharedTool(
      buildTool(() => okAsync(payload)),
      services,
    );

    const result = await handler({}, WORKSPACE_ID);

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual(payload);
    expect(result.content[0]).toEqual({
      type: "text",
      text: JSON.stringify(payload, null, 2),
    });
  });

  it("degrades to a tool error when the executor breaks its own schema", async () => {
    const handler = adaptSharedTool(
      buildTool(() => okAsync({ count: "two" })),
      services,
    );

    const result = await handler({}, WORKSPACE_ID);

    // A protocol error here would be invisible to the model; an isError result
    // is something it can read and report.
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(JSON.stringify(result.content)).toContain("output schema");
  });

  it("maps an executor failure onto an isError result", async () => {
    const handler = adaptSharedTool(
      buildTool(() => errAsync(new Error("boom"))),
      services,
    );

    const result = await handler({}, WORKSPACE_ID);

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("probe failed: boom");
  });

  it("threads the abort signal and progress sink into the executor context", async () => {
    let seen: ToolCtx | undefined;
    const handler = adaptSharedTool(
      buildTool((_args, _services, ctx) => {
        seen = ctx;
        return okAsync({ count: 0, label: "" });
      }),
      services,
    );

    const controller = new AbortController();
    const updates: ToolProgress[] = [];
    await handler({}, WORKSPACE_ID, {
      traceId: "trace-1",
      signal: controller.signal,
      onProgress: (update) => updates.push(update),
    });

    expect(seen?.workspaceId).toBe(WORKSPACE_ID);
    expect(seen?.traceId).toBe("trace-1");
    expect(seen?.signal).toBe(controller.signal);

    seen?.onProgress?.({ progress: 1, total: 5 });
    expect(updates).toEqual([{ progress: 1, total: 5 }]);
  });
});
