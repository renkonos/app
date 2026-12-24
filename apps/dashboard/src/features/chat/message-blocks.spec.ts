import { expect, test } from "bun:test";
import type { UIMessage } from "@tanstack/ai";
import { messageBlocks } from "./message-blocks";

const text = (content: string) => ({ type: "text", content }) as const;
const thinking = (content: string) => ({ type: "thinking", content }) as const;
const call = (id: string, state: string, approval?: object) => ({
  type: "tool-call",
  id,
  name: "artifact_search",
  arguments: "{}",
  state,
  ...(approval ? { approval } : {}),
});

const message = (...parts: object[]): UIMessage =>
  ({ id: "m1", role: "assistant", parts }) as unknown as UIMessage;

const shape = (m: UIMessage) =>
  messageBlocks(m).map((block) =>
    block.type === "activity" ? block.steps.length : block.type,
  );

test("work between two pieces of prose is one block", () => {
  const m = message(
    thinking("plan"),
    call("a", "input-complete"),
    text("First."),
    call("b", "input-complete"),
    call("c", "input-complete"),
    text("Second."),
  );
  expect(shape(m)).toEqual([2, "text", 2, "text"]);
});

test("blank text does not split the work", () => {
  const m = message(
    call("a", "input-complete"),
    text(" \n"),
    thinking(""),
    call("b", "input-complete"),
  );
  expect(shape(m)).toEqual([2]);
});

test("a pending change stays out of the fold", () => {
  const m = message(
    call("a", "input-complete"),
    call("b", "approval-requested", { id: "appr", needsApproval: true }),
  );
  expect(shape(m)).toEqual([1, "approval"]);
});
