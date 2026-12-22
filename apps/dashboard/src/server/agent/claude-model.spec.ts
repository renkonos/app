import { describe, expect, it } from "bun:test";
import type { ModelMessage, StreamChunk, Tool } from "@tanstack/ai";
import { claudeCallConfig, claudeFailure, failureWatch } from "./claude-model";

const tool = (name: string, needsApproval: boolean): Tool => ({
  name,
  description: name,
  needsApproval,
});

const history: ModelMessage[] = [
  { role: "user", content: "find x" },
  { role: "assistant", content: null, toolCalls: [] },
  { role: "tool", toolCallId: "c1", content: '{"found":"heliotrope"}' },
  { role: "user", content: "and now?" },
];

describe("claudeCallConfig", () => {
  it("withholds the tools that need approval, and says so", () => {
    const config = claudeCallConfig({
      messages: history,
      systemPrompts: ["BASE"],
      tools: [tool("artifact_search", false), tool("memory_remember", true)],
    });
    expect(config.tools?.map((t) => t.name)).toEqual(["artifact_search"]);
    expect(config.systemPrompts).toHaveLength(2);
    expect(String(config.systemPrompts?.[1])).toContain("memory_remember");
  });

  it("sends the history as one message, tool results included", () => {
    const { providerMessages } = claudeCallConfig({
      messages: history,
      systemPrompts: [],
      tools: [],
    });
    expect(providerMessages).toHaveLength(1);
    const prompt = String(providerMessages?.[0]?.content);
    expect(prompt).toContain("heliotrope");
    expect(prompt).toContain("and now?");
  });
});

describe("Claude failures", () => {
  const finished = { type: "RUN_FINISHED" } as StreamChunk;

  it("turns a run that claude reports as an error into a failed run", () => {
    const { watchLog, middleware } = failureWatch();
    const onChunk = (chunk: StreamChunk) =>
      middleware.onChunk?.({} as never, chunk);
    expect(onChunk(finished)).toBeUndefined();
    watchLog.debug("provider", {
      chunk: {
        type: "result",
        subtype: "success",
        is_error: true,
        result: "Not logged in · Please run /login",
      },
    });
    expect(onChunk(finished)).toMatchObject({
      type: "RUN_ERROR",
      message: expect.stringContaining("not logged in"),
    });
  });

  it("says how to fix a missing binary, and leaves other errors alone", () => {
    expect(claudeFailure("spawn claude ENOENT")).toContain("binaryPath");
    expect(claudeFailure("overloaded")).toBe("overloaded");
  });
});
