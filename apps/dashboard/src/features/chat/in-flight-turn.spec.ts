import { describe, expect, test } from "bun:test";
import { DEFAULT_WORKSPACE_ID } from "@renkonos/core";
import type { MessageDto } from "~/server/services";
import { hasInFlightAssistantTurn } from "./in-flight-turn";

const base = (overrides: Partial<MessageDto>): MessageDto => ({
  id: "m-1",
  conversationId: "c-1",
  workspaceId: DEFAULT_WORKSPACE_ID,
  role: "assistant",
  position: 1,
  content: "",
  status: "completed",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  ...overrides,
});

describe("hasInFlightAssistantTurn", () => {
  test("true when an assistant row is still streaming", () => {
    expect(
      hasInFlightAssistantTurn([
        base({ id: "u", role: "user", status: "completed", content: "hi" }),
        base({ id: "a", status: "streaming" }),
      ]),
    ).toBe(true);
  });

  test("false for completed / failed / awaiting_approval", () => {
    expect(
      hasInFlightAssistantTurn([
        base({ status: "completed", content: "done" }),
        base({ id: "f", status: "failed", content: "" }),
        base({ id: "p", status: "awaiting_approval", content: "" }),
      ]),
    ).toBe(false);
  });
});
