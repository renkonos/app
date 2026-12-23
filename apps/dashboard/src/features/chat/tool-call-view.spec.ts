import { expect, test } from "bun:test";
import type { ToolCallPart } from "@tanstack/ai";
import { toolCallView } from "./tool-call-view";

test("a denied call reads as denied before the resumed run reports it", () => {
  const call: ToolCallPart = {
    type: "tool-call",
    id: "c1",
    name: "artifact_ingest",
    arguments: "{}",
    state: "approval-responded",
    approval: { id: "approval_c1", needsApproval: true, approved: false },
  };
  const message = { id: "m1", role: "assistant" as const, parts: [call] };
  expect(toolCallView(message, call, false)).toEqual({
    state: "output-denied",
  });
});
