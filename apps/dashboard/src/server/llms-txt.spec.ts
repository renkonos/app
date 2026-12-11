import { describe, expect, it } from "bun:test";
import { TOOL_NAMES } from "@renkonos/agent-tools";
import { renderLlmsFullTxt, renderLlmsTxt } from "./llms-txt";

const info = { host: "recall.local", mcpPort: 4861 };

describe("llms.txt generators (#205)", () => {
  it("index lists every shared tool exactly once", () => {
    const text = renderLlmsTxt(info);
    for (const name of TOOL_NAMES) {
      const mentions = text.match(new RegExp(`^- ${name}:`, "gm")) ?? [];
      expect(mentions).toHaveLength(1);
    }
  });

  it("index carries the MCP endpoint and a pointer to the full reference", () => {
    const text = renderLlmsTxt(info);
    expect(text).toContain("http://recall.local:4861/mcp");
    expect(text).toContain("X-API-Key");
    expect(text).toContain("/llms-full.txt");
  });

  it("full reference documents every tool's parameters", () => {
    const text = renderLlmsFullTxt(info);
    for (const name of TOOL_NAMES) {
      expect(text).toContain(`### ${name}`);
    }
    // Spot-check schema rendering: artifact_search's filters made it through.
    expect(text).toContain("dateFrom");
    expect(text).toContain("includeGraph");
    expect(text).toMatch(/limit \(number; optional, default 5\)/);
  });

  it("marks mutating tools", () => {
    const text = renderLlmsFullTxt(info);
    expect(text).toContain("### memory_remember (mutating");
    expect(text).not.toContain("### artifact_search (mutating");
  });
});
