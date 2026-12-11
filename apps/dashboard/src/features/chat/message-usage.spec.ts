import { describe, expect, test } from "bun:test";
import type { UIMessage } from "ai";
import { ARTIFACT_REFERENCE_PART } from "~/lib/artifact-reference-part";
import {
  contextUsageSegments,
  conversationSources,
  formatTokens,
  lastTurnContextTokens,
} from "./message-usage";

describe("formatTokens", () => {
  test("keeps small counts plain", () => {
    expect(formatTokens(950)).toBe("950");
  });

  test("compacts thousands", () => {
    expect(formatTokens(12_345)).toBe("12.3k");
  });
});

describe("contextUsageSegments", () => {
  test("splits prompt vs completion when both present", () => {
    const segments = contextUsageSegments({
      inputTokens: 1000,
      outputTokens: 250,
      totalTokens: 1250,
      contextLength: 8000,
    });
    expect(segments.map((s) => s.id)).toEqual(["prompt", "completion"]);
    expect(segments.map((s) => s.tokens)).toEqual([1000, 250]);
  });

  test("falls back to a single conversation bucket", () => {
    const segments = contextUsageSegments({
      inputTokens: null,
      outputTokens: null,
      totalTokens: 4200,
      contextLength: null,
    });
    expect(segments).toEqual([
      {
        id: "conversation",
        label: "Conversation",
        tokens: 4200,
        swatchClass: "bg-primary/70",
      },
    ]);
  });
});

describe("conversationSources / lastTurnContextTokens", () => {
  test("dedupes artifact references across the thread", () => {
    const messages = [
      {
        id: "u1",
        role: "user",
        parts: [
          {
            type: ARTIFACT_REFERENCE_PART,
            data: { artifactId: "a1", title: "Notes" },
          },
          {
            type: ARTIFACT_REFERENCE_PART,
            data: { artifactId: "a1", title: "Notes" },
          },
        ],
      },
      {
        id: "u2",
        role: "user",
        parts: [
          {
            type: ARTIFACT_REFERENCE_PART,
            data: { artifactId: "a2", title: "Readme" },
          },
        ],
      },
    ] as UIMessage[];

    expect(conversationSources(messages).map((r) => r.artifactId)).toEqual([
      "a1",
      "a2",
    ]);
  });

  test("reads totalTokens from the latest assistant usage", () => {
    const messages = [
      {
        id: "a1",
        role: "assistant",
        parts: [],
        metadata: {
          usage: {
            inputTokens: 10,
            outputTokens: 5,
            totalTokens: 15,
            contextLength: 8_000,
          },
        },
      },
      {
        id: "a2",
        role: "assistant",
        parts: [],
        metadata: {
          usage: {
            inputTokens: 40,
            outputTokens: 10,
            totalTokens: 50,
            contextLength: 8_000,
          },
        },
      },
    ] as UIMessage[];

    expect(lastTurnContextTokens(messages)).toBe(50);
  });
});
