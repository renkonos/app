import { describe, expect, test } from "bun:test";
import { MCP_ONLY, sharedTools, TOOL_NAMES } from "@renkonos/agent-tools";
import {
  mcpRegisteredToolNames,
  toToolAnnotations,
  toToolTitle,
} from "./default-tools";

describe("agent-tools registry parity", () => {
  test("sharedTools registry covers TOOL_NAMES exactly", () => {
    const sharedKeys = Object.keys(sharedTools).sort();
    const expectedKeys = [...TOOL_NAMES].sort();
    expect(sharedKeys).toEqual(expectedKeys);
  });

  test("each shared tool has a name matching its registry key", () => {
    for (const name of TOOL_NAMES) {
      expect(sharedTools[name].name).toBe(name);
    }
  });

  test("MCP adapter registers shared tools plus MCP-only tools", () => {
    const expected = new Set<string>([...TOOL_NAMES, ...MCP_ONLY]);
    expect(new Set(mcpRegisteredToolNames)).toEqual(expected);
  });
});

describe("MCP tool annotations", () => {
  test("read-only tools are flagged readOnlyHint, not destructive", () => {
    const annotations = toToolAnnotations(sharedTools.graph_search);
    expect(annotations.readOnlyHint).toBe(true);
    expect(annotations.destructiveHint).toBe(false);
  });

  test("HITL-gated writes are flagged writable + destructive", () => {
    const annotations = toToolAnnotations(sharedTools.graph_merge_entities);
    expect(annotations.readOnlyHint).toBe(false);
    expect(annotations.destructiveHint).toBe(true);
  });

  test("an intentionally ungated write is writable but not destructive", () => {
    const annotations = toToolAnnotations(sharedTools.graph_feedback);
    expect(annotations.readOnlyHint).toBe(false);
    expect(annotations.destructiveHint).toBe(false);
  });

  test("readOnlyHint mirrors writes for every shared tool", () => {
    for (const name of TOOL_NAMES) {
      const tool = sharedTools[name];
      expect(toToolAnnotations(tool).readOnlyHint).toBe(!tool.writes);
    }
  });

  test("internet-reaching tools advertise openWorldHint", () => {
    expect(
      toToolAnnotations(sharedTools.artifact_ingest_web).openWorldHint,
    ).toBe(true);
    expect(
      toToolAnnotations(sharedTools.artifact_ingest_repo).openWorldHint,
    ).toBe(true);
    expect(toToolAnnotations(sharedTools.web_search).openWorldHint).toBe(true);
    expect(toToolAnnotations(sharedTools.web_fetch).openWorldHint).toBe(true);
    expect(toToolAnnotations(sharedTools.browser_run).openWorldHint).toBe(true);
  });

  test("repeatable writes advertise idempotentHint", () => {
    expect(toToolAnnotations(sharedTools.artifact_upsert).idempotentHint).toBe(
      true,
    );
    expect(toToolAnnotations(sharedTools.artifact_forget).idempotentHint).toBe(
      true,
    );
  });

  test("hints are omitted rather than guessed when the tool is silent", () => {
    const annotations = toToolAnnotations(sharedTools.artifact_ingest);
    expect(annotations).not.toHaveProperty("idempotentHint");
    expect(annotations).not.toHaveProperty("openWorldHint");
  });

  test("only writers claim idempotency", () => {
    for (const name of TOOL_NAMES) {
      const tool = sharedTools[name];
      if (tool.idempotent !== undefined) expect(tool.writes).toBe(true);
    }
  });
});

describe("MCP tool metadata", () => {
  test("derives a display title from the tool name", () => {
    expect(toToolTitle("artifact_get_chunks")).toBe("Artifact Get Chunks");
    expect(toToolTitle("health_check")).toBe("Health Check");
  });

  test("every shared tool publishes an object output schema", () => {
    // The adapter declares `outputSchema` for all of them, and the SDK rejects
    // a non-object schema at validation time.
    for (const name of TOOL_NAMES) {
      const parsed = sharedTools[name].output.safeParse({});
      expect(parsed.success || parsed.error.issues.length > 0).toBe(true);
      expect(sharedTools[name].output.def.type).toBe("object");
    }
  });
});
