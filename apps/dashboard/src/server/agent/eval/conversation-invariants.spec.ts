import { describe, expect, it } from "bun:test";
import type { Message, ToolCall } from "@renkonos/core";
import { checkConversationInvariants } from "./conversation-invariants";

const message = (
  overrides: Partial<Message> & Pick<Message, "role">,
): Message =>
  ({
    id: overrides.id ?? crypto.randomUUID(),
    conversationId: "c",
    workspaceId: "w",
    position: 0,
    content: "",
    status: "completed",
    createdAt: new Date(),
    ...overrides,
  }) as Message;

const call = (overrides: Partial<ToolCall> = {}): ToolCall => ({
  id: "call-1",
  name: "memory_search",
  arguments: {},
  state: "completed",
  ...overrides,
});

const exchange = (): Message[] => [
  message({ role: "user", position: 0, content: "hi" }),
  message({ role: "assistant", position: 1, content: "hello" }),
];

describe("checkConversationInvariants", () => {
  it("passes a well-formed exchange", () => {
    expect(checkConversationInvariants(exchange())).toEqual([]);
  });

  it("flags a tool call that never reported back", () => {
    const messages = [
      message({ role: "user", position: 0, content: "search" }),
      message({
        role: "assistant",
        position: 1,
        content: "",
        toolCalls: [call({ state: "unresolved" })],
      }),
    ];
    const [violation] = checkConversationInvariants(messages);
    expect(violation?.kind).toBe("unresolved-tool-call");
  });

  it("treats a missing state as unresolved", () => {
    // Rows written before outcomes were persisted parse with the field
    // absent; they are the same hazard as an explicit "unresolved".
    const messages = [
      message({ role: "user", position: 0 }),
      message({
        role: "assistant",
        position: 1,
        toolCalls: [{ id: "c", name: "artifact_get", arguments: {} }],
      }),
    ];
    expect(checkConversationInvariants(messages)).toHaveLength(1);
  });

  it("accepts terminal non-success tool states", () => {
    const messages = [
      message({ role: "user", position: 0 }),
      message({
        role: "assistant",
        position: 1,
        content: "sorry",
        toolCalls: [
          call({ state: "error" }),
          call({ id: "d", state: "denied" }),
        ],
      }),
    ];
    expect(checkConversationInvariants(messages)).toEqual([]);
  });

  it("flags an assistant row stranded mid-stream", () => {
    const messages = [
      message({ role: "user", position: 0 }),
      message({ role: "assistant", position: 1, status: "streaming" }),
      message({ role: "user", position: 2 }),
      message({ role: "assistant", position: 3 }),
    ];
    const kinds = checkConversationInvariants(messages).map((v) => v.kind);
    expect(kinds).toContain("stranded-streaming-row");
  });

  it("allows the final row to still be streaming", () => {
    const messages = [
      message({ role: "user", position: 0 }),
      message({ role: "assistant", position: 1, status: "streaming" }),
    ];
    const kinds = checkConversationInvariants(messages).map((v) => v.kind);
    expect(kinds).not.toContain("stranded-streaming-row");
  });

  it("flags two user turns with no reply between them", () => {
    const messages = [
      message({ role: "user", position: 0 }),
      message({ role: "user", position: 1 }),
      message({ role: "assistant", position: 2 }),
    ];
    const kinds = checkConversationInvariants(messages).map((v) => v.kind);
    expect(kinds).toContain("consecutive-user-turns");
  });

  it("flags a conversation ending on an unanswered question", () => {
    const messages = [...exchange(), message({ role: "user", position: 2 })];
    const kinds = checkConversationInvariants(messages).map((v) => v.kind);
    expect(kinds).toContain("unanswered-user-turn");
  });

  it("flags a position that does not advance", () => {
    const messages = [
      message({ role: "user", position: 1 }),
      message({ role: "assistant", position: 1 }),
    ];
    const kinds = checkConversationInvariants(messages).map((v) => v.kind);
    expect(kinds).toContain("non-monotonic-position");
  });

  it("ignores tool and system rows when checking turn-taking", () => {
    // Tool I/O is persisted alongside the assistant turn that made the call,
    // so a tool row between two turns is not a missing reply.
    const messages = [
      message({ role: "system", position: 0 }),
      message({ role: "user", position: 1 }),
      message({ role: "tool", position: 2, toolCallId: "call-1" }),
      message({ role: "assistant", position: 3, content: "done" }),
    ];
    expect(checkConversationInvariants(messages)).toEqual([]);
  });

  it("reads rows in position order, not array order", () => {
    const [user, assistant] = exchange();
    if (!user || !assistant) throw new Error("fixture");
    expect(checkConversationInvariants([assistant, user])).toEqual([]);
  });
});
