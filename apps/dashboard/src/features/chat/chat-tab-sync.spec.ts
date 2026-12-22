import { describe, expect, test } from "bun:test";
import { chatTabRunMessage, isRunStartedIn } from "./chat-tab-sync";

describe("isRunStartedIn", () => {
  test("accepts a run of this conversation only", () => {
    expect(isRunStartedIn("c1", chatTabRunMessage("c1"))).toBe(true);
    expect(isRunStartedIn("c1", chatTabRunMessage("c2"))).toBe(false);
  });

  test("rejects anything else on the channel", () => {
    expect(isRunStartedIn("c1", null)).toBe(false);
    expect(isRunStartedIn("c1", { type: "busy", conversationId: "c1" })).toBe(
      false,
    );
  });
});
