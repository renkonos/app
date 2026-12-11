import { describe, expect, it } from "bun:test";
import { SettingsSchema } from "@renkonos/core";
import type { ModelMessage } from "ai";
import {
  type CompactionOptions,
  compactModelMessages,
  ELIDED_TOOL_RESULT,
} from "./context-compaction";

const agent = SettingsSchema.parse({}).agent;

const options = (
  overrides: Partial<CompactionOptions> = {},
): CompactionOptions => ({
  contextLength: 8_000,
  threshold: agent.compactionThreshold,
  targetRatio: agent.compactionTargetRatio,
  reserveTokens: 1_000,
  keepRecentToolResults: agent.keepRecentToolResults,
  ...overrides,
});

const toolCall = (id: string): ModelMessage => ({
  role: "assistant",
  content: [
    {
      type: "tool-call",
      toolCallId: id,
      toolName: "artifact_search",
      input: { query: "x" },
    },
  ],
});

const toolResult = (id: string, size = 4_000): ModelMessage => ({
  role: "tool",
  content: [
    {
      type: "tool-result",
      toolCallId: id,
      toolName: "artifact_search",
      output: { type: "text", value: "r".repeat(size) },
    },
  ],
});

/** A conversation of `pairs` call/result pairs, bookended by user text. */
const conversation = (pairs: number, size = 4_000): ModelMessage[] => [
  { role: "user", content: "hello" },
  ...Array.from({ length: pairs }, (_, i) => [
    toolCall(`c-${i}`),
    toolResult(`c-${i}`, size),
  ]).flat(),
  { role: "user", content: "and now?" },
];

const elidedCount = (messages: ModelMessage[]): number =>
  messages.filter((m) => JSON.stringify(m).includes(ELIDED_TOOL_RESULT)).length;

/** A user/assistant turn with no tool call — nothing here is elidable. */
const textTurn = (id: string, size = 4_000): ModelMessage[] => [
  { role: "user", content: `question ${id}` },
  { role: "assistant", content: "a".repeat(size) },
];

/** A complete turn with a single tool call/result — a turn boundary of its own. */
const toolTurn = (id: string, size = 4_000): ModelMessage[] => [
  { role: "user", content: `question ${id}` },
  toolCall(id),
  toolResult(id, size),
];

const textConversation = (turns: number, size = 4_000): ModelMessage[] =>
  Array.from({ length: turns }, (_, i) => textTurn(`t-${i}`, size)).flat();

describe("compactModelMessages", () => {
  it("leaves a conversation under the threshold untouched", () => {
    const messages = conversation(1);
    const out = compactModelMessages(messages, options());
    expect(out.elidedResults).toBe(0);
    expect(out.messages).toBe(messages);
  });

  it("elides oldest-first until the target is met", () => {
    const out = compactModelMessages(conversation(12), options());
    expect(out.elidedResults).toBeGreaterThan(0);
    expect(out.estimatedTokensAfter).toBeLessThan(out.estimatedTokensBefore);
    // Oldest result goes first; the newest survive.
    expect(JSON.stringify(out.messages[2])).toContain(ELIDED_TOOL_RESULT);
    expect(JSON.stringify(out.messages.at(-2))).not.toContain(
      ELIDED_TOOL_RESULT,
    );
  });

  it("keeps every tool call paired with a result", () => {
    // An unpaired call is the shape that makes Ollama reject every later turn
    // in the conversation, permanently (#232) — elision must shrink payloads,
    // never drop messages.
    const messages = conversation(12);
    const out = compactModelMessages(messages, options());
    expect(out.messages).toHaveLength(messages.length);
    const calls = out.messages.filter((m) =>
      JSON.stringify(m).includes('"tool-call"'),
    );
    const results = out.messages.filter((m) =>
      JSON.stringify(m).includes('"tool-result"'),
    );
    expect(results).toHaveLength(calls.length);
  });

  it("never elides the most recent results", () => {
    const out = compactModelMessages(
      conversation(12),
      options({ keepRecentToolResults: 3, targetRatio: 0.01 }),
    );
    const total = 12;
    // Even asked to compact to nothing, the working set survives.
    expect(out.elidedResults).toBe(total - 3);
  });

  it("never elides user messages", () => {
    const out = compactModelMessages(
      conversation(12),
      options({ targetRatio: 0.01 }),
    );
    expect(out.messages[0]).toEqual({ role: "user", content: "hello" });
    expect(out.messages.at(-1)).toEqual({ role: "user", content: "and now?" });
  });

  it("fails open when the context window is unknown", () => {
    const messages = conversation(12);
    const out = compactModelMessages(
      messages,
      options({ contextLength: null }),
    );
    expect(out.elidedResults).toBe(0);
    expect(out.messages).toBe(messages);
  });

  it("skips compaction when the reserve exceeds the window", () => {
    const out = compactModelMessages(
      conversation(12),
      options({ contextLength: 500, reserveTokens: 4_096 }),
    );
    expect(out.elidedResults).toBe(0);
  });

  it("compacts past the trigger, so the next few turns don't re-trigger", () => {
    // The cache-thrash guard. Stopping at the trigger would re-compact every
    // turn, moving the watermark and invalidating the cached prefix each time.
    const out = compactModelMessages(conversation(12), options());
    const usable = 8_000 - 1_000;
    // Comfortably under the trigger, not merely at it. The floor is the
    // protected working set, so the target itself may be out of reach.
    expect(out.estimatedTokensAfter).toBeLessThan(
      usable * agent.compactionThreshold,
    );

    const grown: ModelMessage[] = [
      ...out.messages,
      { role: "assistant", content: "an answer" },
      { role: "user", content: "follow-up" },
    ];
    expect(compactModelMessages(grown, options()).elidedResults).toBe(0);
  });

  it("only advances the watermark — already-elided messages are never rewritten", () => {
    const first = compactModelMessages(conversation(12), options());
    // Enough new traffic to cross the threshold a second time.
    const grown: ModelMessage[] = [
      ...first.messages,
      ...Array.from({ length: 6 }, (_, i) => [
        toolCall(`n-${i}`),
        toolResult(`n-${i}`),
      ]).flat(),
    ];
    const second = compactModelMessages(grown, options());

    expect(second.elidedResults).toBeGreaterThan(0);
    expect(second.watermarkIndex).toBeGreaterThan(first.watermarkIndex);
    // Everything the first pass elided is byte-identical in the second, so the
    // provider's cached prefix survives the watermark moving.
    const prefix = (m: ModelMessage[]) =>
      JSON.stringify(m.slice(0, first.watermarkIndex + 1));
    expect(prefix(second.messages)).toBe(prefix(first.messages));
  });

  it("elides everything it may when the target is out of reach", () => {
    // The protected working set is a floor: three 4k-char results can exceed a
    // small target on their own. Compaction goes as far as it is allowed and
    // stops, rather than eating into the results the turn is still using.
    const out = compactModelMessages(
      conversation(12),
      options({ contextLength: 5_000, targetRatio: 0.05 }),
    );
    expect(out.elidedResults).toBe(9);
    expect(out.estimatedTokensAfter).toBeGreaterThan(5_000 * 0.05);
  });

  it("is idempotent — a second pass finds nothing new to elide", () => {
    const first = compactModelMessages(conversation(12), options());
    const second = compactModelMessages(first.messages, options());
    expect(second.elidedResults).toBe(0);
    expect(elidedCount(second.messages)).toBe(elidedCount(first.messages));
  });

  // #351: a long run of plain text has nothing for elision to shrink, so
  // without this last-resort stage the prompt sent to the provider stays over
  // budget — which Ollama silently truncates against rather than erroring.
  it("drops oldest whole turns once elision alone can't fit the window", () => {
    const messages = textConversation(12);
    const out = compactModelMessages(messages, options());
    expect(out.elidedResults).toBe(0);
    expect(out.droppedMessages).toBeGreaterThan(0);
    expect(out.messages).toHaveLength(messages.length - out.droppedMessages);
    expect(out.estimatedTokensAfter).toBeLessThanOrEqual(8_000 - 1_000);
    // Dropped at a turn boundary, not mid-turn: the newest turn is intact.
    expect(out.messages.at(-2)).toEqual(messages.at(-2));
    expect(out.messages.at(-1)).toEqual(messages.at(-1));
  });

  it("keeps the newest turn even when it alone still overflows the window", () => {
    const messages = [...textConversation(3), ...textTurn("huge", 40_000)];
    const out = compactModelMessages(messages, options());
    // An over-budget newest turn beats an empty prompt.
    expect(out.messages).toEqual(textTurn("huge", 40_000));
    expect(out.estimatedTokensAfter).toBeGreaterThan(8_000 - 1_000);
  });

  it("never drops a message with a tool call still on the wire", () => {
    // Same #232 guarantee as elision: a dropped call-without-result would
    // make Ollama's OpenAI-compatible endpoint reject every later turn.
    const messages: ModelMessage[] = [
      ...textConversation(6),
      toolCall("last"),
      toolResult("last", 40_000),
    ];
    const out = compactModelMessages(messages, options());
    const calls = out.messages.filter((m) =>
      JSON.stringify(m).includes('"tool-call"'),
    );
    const results = out.messages.filter((m) =>
      JSON.stringify(m).includes('"tool-result"'),
    );
    expect(results).toHaveLength(calls.length);
  });

  // Production regression: an old turn with just one tool call stayed fully
  // protected by a flat, whole-conversation `keepRecentToolResults` count —
  // not because it was recent, but only because no later turn had added
  // enough tool-call volume elsewhere to push the running total past the
  // threshold. That forced the disruptive whole-turn-drop fallback instead
  // of gracefully eliding it.
  it("elides an old turn's tool result even though the whole conversation never clears the flat keepRecentToolResults count", () => {
    // Two turns, one tool call each — the total never exceeds
    // keepRecentToolResults(3), the exact shape that used to leave both
    // fully protected and fall straight to the drop fallback.
    const messages = [
      ...toolTurn("old", 10_000),
      ...textConversation(2),
      ...toolTurn("new", 4_000),
      ...textConversation(2),
    ];
    const out = compactModelMessages(
      messages,
      options({ keepRecentToolResults: 3 }),
    );
    expect(out.elidedResults).toBeGreaterThan(0);
    expect(out.droppedMessages).toBe(0);
    // The old turn's result shrinks; the newer turn's own result is untouched.
    expect(JSON.stringify(out.messages[2])).toContain(ELIDED_TOOL_RESULT);
  });

  it("still protects the newest turn's own results up to keepRecentToolResults", () => {
    const messages = [
      ...textConversation(3),
      ...toolTurn("t-0", 4_000),
      ...toolTurn("t-1", 4_000),
    ];
    const out = compactModelMessages(
      messages,
      options({ keepRecentToolResults: 1, targetRatio: 0.01 }),
    );
    // The newest turn's one result survives; only the older turn's is touched.
    expect(out.elidedResults).toBe(1);
    expect(JSON.stringify(out.messages.at(-1))).not.toContain(
      ELIDED_TOOL_RESULT,
    );
  });
});
