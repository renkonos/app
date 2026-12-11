import { describe, expect, it } from "bun:test";
import { okAsync } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import {
  executeMemoryQuery,
  memoryQuery,
  memoryQueryInput,
} from "./memory-query";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";
const ctx: ToolCtx = { workspaceId: TEST_WORKSPACE_ID };

const services = {
  entityRepo: {
    findByName: () =>
      okAsync({ id: "entity-1", name: "Ada Lovelace", type: "Person" }),
  },
} as unknown as AgentToolServices;

describe("memory_query tool", () => {
  it("runs a script end to end and returns its result", async () => {
    const input = memoryQueryInput.parse({
      code: `return graph.search("Ada Lovelace").entity.name;`,
    });
    const result = await executeMemoryQuery(input, services, ctx).match(
      (ok) => ok,
      (err) => {
        throw err;
      },
    );
    expect(result.result).toBe("Ada Lovelace");
    expect(result.truncated).toBe(false);
    expect(typeof result.durationMs).toBe("number");
  });

  it("ignores a legacy mode field instead of rejecting the call", () => {
    // `mode` was a dead schema field, dropped to save request tokens; a model
    // still emitting it from an older prompt must not fail the call.
    const parsed = memoryQueryInput.safeParse({
      code: "return 1;",
      mode: "readonly",
    });
    expect(parsed.success).toBe(true);
  });

  it("defaults timeoutMs to 10s", () => {
    const input = memoryQueryInput.parse({ code: "return 1;" });
    expect(input.timeoutMs).toBe(10_000);
  });

  it("rejects a timeoutMs above the max", () => {
    const parsed = memoryQueryInput.safeParse({
      code: "return 1;",
      timeoutMs: 60_001,
    });
    expect(parsed.success).toBe(false);
  });

  it("keeps its ceiling inside the wrapper's own tool deadline", () => {
    // The sandbox budget must be the one that fires first; past
    // settings.agent.toolTimeoutMs the wrapper cancels the call instead, and
    // the sandbox's own "timed out after Nms" diagnostic is lost.
    const parsed = memoryQueryInput.parse({
      code: "return 1;",
      timeoutMs: 60_000,
    });
    expect(parsed.timeoutMs).toBeLessThan(
      SettingsSchema.parse({}).agent.toolTimeoutMs,
    );
  });

  it("is read-only: writes and mutating are both false", () => {
    expect(memoryQuery.writes).toBe(false);
    expect(memoryQuery.mutating).toBe(false);
  });
});
