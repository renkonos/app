import { describe, expect, it } from "bun:test";
import type { AgentToolServices, MutationGate } from "@renkonos/agent-tools";
import { SettingsSchema } from "@renkonos/core";
import { CHAT_TOOL_NAMES } from "../tool-name";
import { buildChatTools } from "./index";

const WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";

const build = (disabledTools: string[]) => {
  const settings = SettingsSchema.parse({ agent: { disabledTools } });
  const mutationGate: MutationGate = { retrievalSeen: false };
  return buildChatTools({
    workspaceId: WORKSPACE_ID,
    settings,
    services: {} as AgentToolServices,
    mutationGate,
  });
};

describe("buildChatTools", () => {
  it("exposes the whole chat surface by default", () => {
    expect(Object.keys(build([])).sort()).toEqual([...CHAT_TOOL_NAMES].sort());
  });

  it("withholds a disabled tool from the model entirely", () => {
    const tools = build(["browser_run", "web_search"]);

    expect(tools.browser_run).toBeUndefined();
    expect(tools.web_search).toBeUndefined();
    expect(tools.memory_query).toBeDefined();
  });

  it("ignores a disabled name that isn't part of the chat surface", () => {
    // MCP-only and admin tools may legitimately appear in a stale settings
    // file; they must not disturb the rest of the surface.
    const tools = build(["graph_merge_entities", "not_a_tool"]);

    expect(Object.keys(tools).sort()).toEqual([...CHAT_TOOL_NAMES].sort());
  });
});
