import { describe, expect, test } from "bun:test";
import { episodeOrigin } from "./episode-origin";

const CONVERSATION_ID = "0b9c2f4e-7d1a-4c3b-9e8f-1a2b3c4d5e6f";

describe("episodeOrigin", () => {
  test("a search episode is from a topic, wherever it renders", () => {
    const episode = { contextOrigin: "search", conversationId: null } as const;
    expect(episodeOrigin(episode, "workspace")).toEqual({ kind: "topic" });
    expect(episodeOrigin(episode, "conversation")).toEqual({ kind: "topic" });
  });

  test("a chat episode inside its own conversation needs no link", () => {
    expect(
      episodeOrigin(
        { contextOrigin: "conversation", conversationId: CONVERSATION_ID },
        "conversation",
      ),
    ).toEqual({ kind: "this-conversation" });
  });

  test("a chat episode on the workspace page links to its chat", () => {
    expect(
      episodeOrigin(
        { contextOrigin: "conversation", conversationId: CONVERSATION_ID },
        "workspace",
      ),
    ).toEqual({ kind: "chat", conversationId: CONVERSATION_ID });
  });

  test("a chat episode whose chat was deleted is not mistaken for a topic", () => {
    expect(
      episodeOrigin(
        { contextOrigin: "conversation", conversationId: null },
        "workspace",
      ),
    ).toEqual({ kind: "deleted-chat" });
  });
});
