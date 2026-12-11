import { describe, expect, test } from "bun:test";
import {
  chatTabBusyMessage,
  isChatTabBusyMessage,
  remoteBusyForConversation,
} from "./chat-tab-sync";

describe("chat-tab-sync", () => {
  test("isChatTabBusyMessage accepts well-formed busy events", () => {
    expect(isChatTabBusyMessage(chatTabBusyMessage("c1", true))).toBe(true);
    expect(isChatTabBusyMessage({ type: "busy", conversationId: "c1" })).toBe(
      false,
    );
    expect(isChatTabBusyMessage(null)).toBe(false);
  });

  test("remoteBusyForConversation ignores other conversation ids", () => {
    expect(
      remoteBusyForConversation("c1", chatTabBusyMessage("c2", true), false),
    ).toBe(false);
    expect(
      remoteBusyForConversation("c1", chatTabBusyMessage("c2", false), true),
    ).toBe(true);
  });

  test("remoteBusyForConversation tracks busy then clear for same id", () => {
    const busy = remoteBusyForConversation(
      "c1",
      chatTabBusyMessage("c1", true),
      false,
    );
    expect(busy).toBe(true);
    expect(
      remoteBusyForConversation("c1", chatTabBusyMessage("c1", false), busy),
    ).toBe(false);
  });
});
