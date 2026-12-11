import { describe, expect, it } from "bun:test";
import { isOk } from "@onrails/result";
import { executeMemoryDescribe } from "./memory-describe";
import { TOOL_NAMES } from "./tool-name";
import type { AgentToolServices, ToolCtx } from "./types";

const ctx: ToolCtx = { workspaceId: "00000000-0000-4000-8000-000000000099" };
const services = {} as AgentToolServices;

describe("executeMemoryDescribe", () => {
  it("reports the engine, capabilities, and grouped tool surface", async () => {
    const result = await executeMemoryDescribe({}, services, ctx);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.engine).toBe("renkonos");
    expect(Object.keys(result.value.capabilities)).toEqual([
      "hybridRetrieval",
      "temporalAsOf",
      "workspaceScoping",
      "evidenceGrounding",
    ]);
    // It advertises itself.
    expect(result.value.tools.memory).toContain("memory_describe");
  });

  it("groups every registered tool exactly once (no drift)", async () => {
    const result = await executeMemoryDescribe({}, services, ctx);
    if (!isOk(result)) throw new Error("expected ok");
    const grouped = Object.values(result.value.tools).flat();
    expect(grouped.sort()).toEqual([...TOOL_NAMES].sort());
  });
});
