import { describe, expect, test } from "bun:test";
import type { ToolCallPart, UIMessage } from "@tanstack/ai";
import { hasInFlightIngestTool } from "./use-ingest-tool-toast-sync";

const withCall = (
  name: string,
  call: Pick<ToolCallPart, "state" | "output">,
): UIMessage[] => [
  {
    id: "m1",
    role: "assistant",
    parts: [{ type: "tool-call", id: "c1", name, arguments: "{}", ...call }],
  },
];

describe("hasInFlightIngestTool", () => {
  test("false when no ingest tools", () => {
    expect(
      hasInFlightIngestTool(
        withCall("artifact_search", { state: "input-complete" }),
      ),
    ).toBe(false);
  });

  test.each([
    "input-streaming",
    "input-complete",
    "approval-responded",
  ] as const)("true while an ingest call is %s", (state) => {
    expect(
      hasInFlightIngestTool(withCall("artifact_ingest_web", { state })),
    ).toBe(true);
  });

  test("false once the ingest call has output, or still waits for the user", () => {
    expect(
      hasInFlightIngestTool(
        withCall("artifact_ingest", { state: "complete", output: { id: "a" } }),
      ),
    ).toBe(false);
  });
});
