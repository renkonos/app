import { estimateTokensFromChars, logger } from "@renkonos/core";
import type { ModelMessage, ToolResultPart } from "ai";

/**
 * Stands in for a tool result dropped to fit the context window. Model-facing
 * on purpose: an elided result must not read as an empty one, or the model
 * will conclude the tool found nothing rather than calling it again.
 */
export const ELIDED_TOOL_RESULT =
  "[elided to fit the context window. Call the tool again if you need this result.]";

export type CompactionOptions = {
  /** Catalog context window for the model actually running, or null if unknown. */
  contextLength: number | null;
  threshold: number;
  targetRatio: number;
  reserveTokens: number;
  keepRecentToolResults: number;
};

export type CompactionOutcome = {
  messages: ModelMessage[];
  elidedResults: number;
  estimatedTokensBefore: number;
  estimatedTokensAfter: number;
  /** Newest message index touched; -1 when nothing was elided. */
  watermarkIndex: number;
  /** Whole leading messages dropped by the last-resort stage below. */
  droppedMessages: number;
};

const estimateMessageTokens = (message: ModelMessage): number =>
  estimateTokensFromChars(JSON.stringify(message)?.length ?? 0);

const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

const isToolResult = (part: unknown): part is ToolResultPart =>
  typeof part === "object" &&
  part !== null &&
  (part as { type?: unknown }).type === "tool-result";

const isElided = (part: ToolResultPart): boolean =>
  part.output.type === "text" && part.output.value === ELIDED_TOOL_RESULT;

/**
 * Replaces a result's payload while keeping the part itself intact.
 *
 * Removing the message instead would strand its `tool_call` — the orphaned-call
 * shape that makes Ollama's OpenAI-compatible endpoint reject every later turn
 * in the conversation, permanently (see #232). Only the payload shrinks.
 */
const elidePart = (part: ToolResultPart): ToolResultPart => ({
  ...part,
  output: { type: "text", value: ELIDED_TOOL_RESULT },
});

const elideMessage = (message: ModelMessage): ModelMessage =>
  message.role !== "tool" || !Array.isArray(message.content)
    ? message
    : {
        ...message,
        content: message.content.map((part) =>
          isToolResult(part) ? elidePart(part) : part,
        ),
      };

/** Indices of messages holding at least one not-yet-elided tool result. */
const elidableIndices = (messages: ModelMessage[]): number[] =>
  messages.flatMap((message, index) =>
    message.role === "tool" &&
    Array.isArray(message.content) &&
    message.content.some((part) => isToolResult(part) && !isElided(part))
      ? [index]
      : [],
  );

/**
 * Index of every "turn" boundary: 0, plus every later index holding a user
 * message. A turn runs from one boundary up to (not including) the next —
 * the user message through everything that follows it (tool-calls,
 * tool-results, the eventual answer) — so {@link dropOldestTurns} can cut at
 * a boundary without ever separating a tool-call from its result.
 */
const turnBoundaries = (messages: ModelMessage[]): number[] => {
  const boundaries = messages.flatMap((message, index) =>
    index === 0 || message.role === "user" ? [index] : [],
  );
  return boundaries.length > 0 ? boundaries : [0];
};

/**
 * Splits elidable indices at the boundary of the newest turn that actually
 * has tool results: everything from an earlier turn, plus everything in
 * that turn beyond `keepRecentToolResults`, is fair game for elision —
 * oldest first, as the caller already expects.
 *
 * Compaction runs on history posted *before* the in-progress turn makes any
 * tool calls (see `buildModelMessages` in `turn.ts`), so the trailing turn —
 * the newest by message index — never has tool results of its own yet.
 * Using it as the boundary would make `keepRecentToolResults` protect
 * nothing at all, every single time. The boundary that matters is the most
 * recent turn that *produced* results, found from the last elidable index
 * rather than from the message array's tail.
 *
 * A flat count spanning the whole conversation (the pre-turn-aware
 * behaviour) let one old turn with only a couple of tool calls stay fully
 * protected — not because it was recent, but only because later turns
 * hadn't yet added enough tool-call volume elsewhere to push the running
 * total past the threshold. That forced the disruptive whole-turn-drop
 * fallback below instead of gracefully eliding the old turn's results, and
 * was visible in production as a turn several messages back — nothing to do
 * with the turn in progress — vanishing outright rather than shrinking.
 */
const elidableAcrossTurns = (
  messages: ModelMessage[],
  elidable: number[],
  keepRecentToolResults: number,
): number[] => {
  const lastElidable = elidable.at(-1);
  if (lastElidable === undefined) return elidable;
  const newestTurnStart =
    turnBoundaries(messages)
      .filter((boundary) => boundary <= lastElidable)
      .at(-1) ?? 0;
  const old = elidable.filter((index) => index < newestTurnStart);
  const newest = elidable.filter((index) => index >= newestTurnStart);
  const newestElidable =
    keepRecentToolResults > 0
      ? newest.slice(0, -keepRecentToolResults)
      : newest;
  return [...old, ...newestElidable];
};

/**
 * Last-resort stage once eliding tool results alone can't make room: a long
 * run of plain text, or a conversation whose `keepRecentToolResults` guard
 * held everything back, can still leave the prompt over the hard `usable`
 * cap — the one a provider like Ollama silently truncates against instead of
 * erroring (#237, #351), destroying the system prompt in the process.
 *
 * Drops whole oldest turns (never a partial one, so a tool-call is never
 * split from its result — the #232 orphan shape) until the remainder fits,
 * always keeping at least the newest turn even if it alone still overflows:
 * an over-budget turn beats an empty one.
 */
const dropOldestTurns = (
  messages: ModelMessage[],
  tokens: number[],
  usable: number,
  total: number,
): { messages: ModelMessage[]; total: number; droppedMessages: number } => {
  const boundaries = turnBoundaries(messages);
  let start = 0;
  let remaining = total;
  for (let i = 0; i < boundaries.length - 1; i++) {
    if (remaining <= usable) break;
    const from = boundaries[i] as number;
    const to = boundaries[i + 1] as number;
    remaining -= sum(tokens.slice(from, to));
    start = to;
  }
  return {
    messages: messages.slice(start),
    total: remaining,
    droppedMessages: start,
  };
};

type ElisionOutcome = {
  messages: ModelMessage[];
  tokens: number[];
  total: number;
  elidedResults: number;
  /** Newest message index touched; -1 when nothing was elided. */
  watermarkIndex: number;
};

/**
 * Elides tool results from oldest to newest — skipping the newest
 * `keepRecentToolResults`, already excluded from `elidable` by the caller —
 * until the total is at or under `target`, or the candidates run out.
 */
const elideToTarget = (
  messages: ModelMessage[],
  tokens: number[],
  elidable: number[],
  target: number,
  total: number,
): ElisionOutcome => {
  const next = [...messages];
  const nextTokens = [...tokens];
  let remaining = total;
  let elidedResults = 0;
  let watermarkIndex = -1;

  for (const index of elidable) {
    if (remaining <= target) break;
    const message = elideMessage(next[index] as ModelMessage);
    const cost = estimateMessageTokens(message);
    remaining -= (nextTokens[index] ?? 0) - cost;
    nextTokens[index] = cost;
    next[index] = message;
    watermarkIndex = index;
    elidedResults += 1;
  }

  return {
    messages: next,
    tokens: nextTokens,
    total: remaining,
    elidedResults,
    watermarkIndex,
  };
};

/**
 * Bounds the model's view of the conversation by eliding old tool results.
 *
 * Only the prompt is affected: persisted rows and the transcript the user sees
 * are untouched, so this can never lose history — it only stops replaying all
 * of it to the model.
 *
 * Compacts past the trigger down to `targetRatio` rather than just under it.
 * Stopping at the trigger would re-compact next turn, moving the watermark
 * every turn and invalidating the provider's cached prompt prefix; the gap
 * gives several turns of byte-identical prefix between moves.
 */
export function compactModelMessages(
  messages: ModelMessage[],
  options: CompactionOptions,
): CompactionOutcome {
  const perMessage = messages.map(estimateMessageTokens);
  const before = sum(perMessage);
  const unchanged: CompactionOutcome = {
    messages,
    elidedResults: 0,
    estimatedTokensBefore: before,
    estimatedTokensAfter: before,
    watermarkIndex: -1,
    droppedMessages: 0,
  };

  // Fail open on an unknown or unusable budget: today's behaviour is a turn
  // that may overflow, which beats truncating against a guessed number.
  if (options.contextLength === null) return unchanged;
  const usable = options.contextLength - options.reserveTokens;
  if (usable <= 0) {
    logger.warn(
      {
        contextLength: options.contextLength,
        reserveTokens: options.reserveTokens,
      },
      "agent.compaction: reserve exceeds the context window; skipping",
    );
    return unchanged;
  }
  if (before <= usable * options.threshold) return unchanged;

  // The newest turn's results are the working set of the turn in progress,
  // so they are the last thing worth dropping — but only that turn's; an
  // older turn's results are fair game regardless of how few it has.
  const candidates = elidableIndices(messages);
  const elidable = elidableAcrossTurns(
    messages,
    candidates,
    options.keepRecentToolResults,
  );

  const target = usable * options.targetRatio;
  const elided = elideToTarget(messages, perMessage, elidable, target, before);
  let next = elided.messages;
  let tokens = elided.tokens;
  let total = elided.total;
  const { elidedResults, watermarkIndex } = elided;

  // Elision only shrinks tool results, so plain text alone (or a
  // `keepRecentToolResults` guard that held back everything elidable) can
  // leave the prompt over the hard `usable` cap even after the loop above.
  let droppedMessages = 0;
  if (total > usable) {
    const dropped = dropOldestTurns(next, tokens, usable, total);
    next = dropped.messages;
    tokens = tokens.slice(dropped.droppedMessages);
    total = dropped.total;
    droppedMessages = dropped.droppedMessages;
  }

  if (elidedResults === 0 && droppedMessages === 0) return unchanged;
  logger.info(
    { before, after: total, elidedResults, watermarkIndex, droppedMessages },
    "agent.compaction: elided tool results to fit the context window",
  );
  return {
    messages: next,
    elidedResults,
    estimatedTokensBefore: before,
    estimatedTokensAfter: total,
    watermarkIndex,
    droppedMessages,
  };
}
