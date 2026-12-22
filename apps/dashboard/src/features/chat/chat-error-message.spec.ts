import { describe, expect, test } from "bun:test";
import { chatErrorMessage, isLostRun } from "./chat-error-message";

describe("isLostRun", () => {
  test("separates a lost connection from a run that failed", () => {
    expect(
      isLostRun({ message: 'Unknown or expired memory stream run: "r"' }),
    ).toBe(true);
    expect(isLostRun({ message: "Stream response body read failed" })).toBe(
      true,
    );
    expect(isLostRun({ message: "model exploded" })).toBe(false);
    expect(isLostRun(null)).toBe(false);
  });
});

describe("chatErrorMessage", () => {
  test("rewrites transient network failures into actionable copy", () => {
    for (const message of [
      "TypeError: Failed to fetch",
      "NetworkError when attempting to fetch resource",
      "fetch failed",
      "connect ECONNREFUSED 127.0.0.1:11434",
      "net::ERR_CONNECTION_RESET",
    ]) {
      expect(chatErrorMessage({ message })).toBe(
        "Couldn't reach the model. Check that Ollama is running, then retry.",
      );
    }
  });

  test("passes through a meaningful domain error unchanged", () => {
    expect(
      chatErrorMessage({ message: "No completion model configured" }),
    ).toBe("No completion model configured");
  });

  test("falls back when there is no message", () => {
    expect(chatErrorMessage(null)).toBe("Something went wrong.");
    expect(chatErrorMessage({ message: "   " })).toBe("Something went wrong.");
  });
});
