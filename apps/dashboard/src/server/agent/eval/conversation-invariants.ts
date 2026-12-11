import type { Message } from "@renkonos/core";

/**
 * Structural checks over a persisted conversation (#236).
 *
 * These are deliberately separate from answer quality. A conversation can be
 * perfectly scored and still carry a defect that poisons every *later* turn —
 * the tool-call/result pairing bug (#232) is the canonical one: an assistant
 * row holding a call that never reported back is replayed into the next
 * request's history, and Ollama's OpenAI-compatible endpoint then rejects the
 * whole conversation permanently. Nothing detects that from an F1 score, and
 * nothing detected it at all before this ran over a real multi-turn history.
 *
 * Pure over rows so the deterministic tier can assert them after every turn
 * without a model, and the scored tier can report them alongside quality.
 */

/** A single structural defect, addressed to the row that carries it. */
export type ConversationViolation = {
  kind:
    | "unresolved-tool-call"
    | "stranded-streaming-row"
    | "non-monotonic-position"
    | "consecutive-user-turns"
    | "unanswered-user-turn";
  messageId: string;
  detail: string;
};

/**
 * A call with no terminal state never reported back. It rehydrates as an
 * error part rather than a result, so the *conversation* survives — but the
 * turn that wrote it lost the tool's output, which is a real defect and the
 * signature of a turn that died mid-loop.
 */
const unresolvedToolCalls = (message: Message): ConversationViolation[] =>
  (message.toolCalls ?? [])
    .filter((call) => (call.state ?? "unresolved") === "unresolved")
    .map((call) => ({
      kind: "unresolved-tool-call" as const,
      messageId: message.id,
      detail: `tool ${call.name} (${call.id}) never reported a terminal state`,
    }));

/**
 * `streaming` is the placeholder an in-flight turn writes before it finalizes.
 * Once a later message exists the turn it belonged to is over, so a row still
 * in that state means the finalize boundary never ran.
 */
const strandedStreamingRows = (
  ordered: readonly Message[],
): ConversationViolation[] =>
  ordered
    .slice(0, -1)
    .filter((m) => m.status === "streaming")
    .map((m) => ({
      kind: "stranded-streaming-row" as const,
      messageId: m.id,
      detail: `assistant row left in "streaming" with later messages present`,
    }));

/**
 * Turn-taking: two user rows in a row means a turn produced no assistant
 * message at all, and a trailing user row means the last turn was never
 * answered. Both read as "the conversation just stopped" in the UI.
 *
 * `tool` and `system` rows are transparent here — tool I/O is persisted
 * alongside the assistant turn that made the call, and a system row isn't a
 * turn.
 */
function turnTaking(ordered: readonly Message[]): ConversationViolation[] {
  const turns = ordered.filter(
    (m) => m.role === "user" || m.role === "assistant",
  );
  const violations: ConversationViolation[] = [];
  for (const [index, message] of turns.entries()) {
    if (message.role !== "user") continue;
    const next = turns[index + 1];
    if (!next) {
      violations.push({
        kind: "unanswered-user-turn",
        messageId: message.id,
        detail: "conversation ends on a user message with no reply",
      });
      continue;
    }
    if (next.role === "user") {
      violations.push({
        kind: "consecutive-user-turns",
        messageId: next.id,
        detail: "two user messages with no assistant turn between them",
      });
    }
  }
  return violations;
}

/** Positions are the replay order; a repeat or a regression corrupts history. */
function positions(ordered: readonly Message[]): ConversationViolation[] {
  const violations: ConversationViolation[] = [];
  for (let i = 1; i < ordered.length; i++) {
    const previous = ordered[i - 1];
    const current = ordered[i];
    if (!previous || !current) continue;
    if (current.position <= previous.position) {
      violations.push({
        kind: "non-monotonic-position",
        messageId: current.id,
        detail: `position ${current.position} does not advance past ${previous.position}`,
      });
    }
  }
  return violations;
}

/**
 * Every structural violation in a persisted conversation, in row order.
 * Empty means the history is safe to replay into another turn.
 */
export function checkConversationInvariants(
  messages: readonly Message[],
): ConversationViolation[] {
  const ordered = [...messages].sort((a, b) => a.position - b.position);
  return [
    ...positions(ordered),
    ...strandedStreamingRows(ordered),
    ...ordered.flatMap(unresolvedToolCalls),
    ...turnTaking(ordered),
  ];
}

/** One-line-per-violation rendering for a test failure or a run report. */
export const formatViolations = (
  violations: readonly ConversationViolation[],
): string =>
  violations.map((v) => `  [${v.kind}] ${v.messageId}: ${v.detail}`).join("\n");
