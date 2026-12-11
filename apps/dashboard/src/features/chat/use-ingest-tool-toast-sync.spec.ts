import { describe, expect, test } from "bun:test";
import type { UIMessage } from "ai";
import { hasInFlightIngestTool } from "./use-ingest-tool-toast-sync";

const msg = (parts: UIMessage["parts"]): UIMessage =>
  ({ id: "m1", role: "assistant", parts }) as UIMessage;

describe("hasInFlightIngestTool", () => {
  test("false when no ingest tools", () => {
    expect(
      hasInFlightIngestTool([
        msg([{ type: "text", text: "hi" } as UIMessage["parts"][number]]),
      ]),
    ).toBe(false);
  });

  test("true for in-flight artifact_ingest_web tool part", () => {
    expect(
      hasInFlightIngestTool([
        msg([
          {
            type: "tool-artifact_ingest_web",
            state: "input-available",
            toolCallId: "c1",
            input: { url: "https://example.com" },
          } as UIMessage["parts"][number],
        ]),
      ]),
    ).toBe(true);
  });

  test("false once ingest tool has output", () => {
    expect(
      hasInFlightIngestTool([
        msg([
          {
            type: "tool-artifact_ingest",
            state: "output-available",
            toolCallId: "c1",
            input: { title: "x", type: "note", content: "y" },
            output: { artifactId: "a", title: "x", type: "note" },
          } as UIMessage["parts"][number],
        ]),
      ]),
    ).toBe(false);
  });

  test("true for dynamic-tool memory_remember while streaming input", () => {
    expect(
      hasInFlightIngestTool([
        msg([
          {
            type: "dynamic-tool",
            toolName: "memory_remember",
            state: "input-streaming",
            toolCallId: "c1",
            input: {},
          } as UIMessage["parts"][number],
        ]),
      ]),
    ).toBe(true);
  });
});
