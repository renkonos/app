import {
  collectCitationTargets,
  type JsonObject,
  type JsonValue,
  type ToolCall,
} from "@renkonos/core";
import {
  fromSpecTokenUsage,
  type RunFinishedEvent,
  type StreamChunk,
  type TokenUsage,
} from "@tanstack/ai";

/**
 * The turn's view of what the model has emitted so far, folded from the
 * stream: that is the only view that also covers the cancelled and errored
 * paths, and the only one with each call's *result*, which is what lets a
 * reload replay real tool cards.
 */
export type PartialTurn = {
  /** Every text delta of the turn: what the user has seen. */
  text: string;
  /**
   * The text since the last tool activity. Text before a tool call is a
   * preamble ("Let me check that..."), so only this counts as the answer.
   */
  answer: string;
  toolCalls: ToolCall[];
  /**
   * Artifact/chunk pairs this turn's tool results actually surfaced, keyed by
   * `citationKey`. Collected here, off the full result, because the copy kept
   * on `toolCalls` is truncated past `MAX_PERSISTED_TOOL_OUTPUT_CHARS` — and
   * a big search is exactly the turn with the most to cite.
   */
  citationTargets: Set<string>;
  /** Summed over the turn's model calls. */
  usage?: TokenUsage;
  /** Why the last model call ended. */
  finishReason?: RunFinishedEvent["finishReason"];
  /** Set when the run ended in an error. */
  error?: string;
};

/** `toolCalls` seeds the calls an approval resume is about to settle. */
export const newPartialTurn = (toolCalls: ToolCall[] = []): PartialTurn => ({
  text: "",
  answer: "",
  toolCalls,
  citationTargets: new Set(),
});

export const isJsonObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Per-call ceiling on persisted tool output. Results are unbounded by nature
 * (a search can match every chunk), and this one gets replayed into the prompt
 * on every later turn, so past the ceiling we keep a prefix and say so.
 */
const MAX_PERSISTED_TOOL_OUTPUT_CHARS = 4_000;

function boundPersistedOutput(output: unknown): JsonValue {
  const text = JSON.stringify(output ?? null) ?? "null";
  return text.length <= MAX_PERSISTED_TOOL_OUTPUT_CHARS
    ? ((output ?? null) as JsonValue)
    : {
        truncated: true,
        note: `Output was ${text.length} characters; only the first ${MAX_PERSISTED_TOOL_OUTPUT_CHARS} are retained.`,
        preview: text.slice(0, MAX_PERSISTED_TOOL_OUTPUT_CHARS),
      };
}

/** Tool results and arguments arrive as text; most of it is JSON. */
export const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

/** Updates a call by id; an id the stream never announced is ignored. */
function updateToolCall(
  partial: PartialTurn,
  id: string,
  patch: Omit<Partial<ToolCall>, "id" | "name">,
): void {
  partial.toolCalls = partial.toolCalls.map((call) =>
    call.id === id ? { ...call, ...patch } : call,
  );
}

type ToolResultChunk = Extract<StreamChunk, { type: "TOOL_CALL_RESULT" }>;

/** `{"error": "..."}` is how the engine reports a throwing tool. */
const errorTextOf = (output: unknown): string =>
  isJsonObject(output) && typeof output.error === "string"
    ? output.error
    : typeof output === "string"
      ? output
      : JSON.stringify(output);

function foldToolResult(partial: PartialTurn, chunk: ToolResultChunk): void {
  const { toolCallId, metadata } = chunk;
  const output =
    typeof chunk.content === "string"
      ? parseJson(chunk.content)
      : chunk.content;
  if (metadata?.tanstack?.toolResultOutcome === "denied") {
    updateToolCall(partial, toolCallId, { state: "denied" });
    return;
  }
  if (metadata?.tanstack?.state === "output-error") {
    updateToolCall(partial, toolCallId, {
      state: "error",
      errorText: errorTextOf(output),
    });
    return;
  }
  // The result is paired with the call's own input: an `artifact_get_chunks`
  // result names its chunks but not their artifact.
  const call = partial.toolCalls.find((c) => c.id === toolCallId);
  for (const target of collectCitationTargets(call?.arguments ?? {}, output)) {
    partial.citationTargets.add(target);
  }
  updateToolCall(partial, toolCallId, {
    state: "completed",
    output: boundPersistedOutput(output),
  });
}

const addUsage = (
  total: TokenUsage | undefined,
  { usage }: Pick<RunFinishedEvent, "usage">,
): TokenUsage | undefined => {
  const step = Array.isArray(usage) ? fromSpecTokenUsage(usage) : usage;
  if (!total || !step) return step ?? total;
  return {
    promptTokens: total.promptTokens + step.promptTokens,
    completionTokens: total.completionTokens + step.completionTokens,
    totalTokens: total.totalTokens + step.totalTokens,
  };
};

function foldRunFinished(partial: PartialTurn, chunk: RunFinishedEvent): void {
  partial.usage = addUsage(partial.usage, chunk);
  partial.finishReason = chunk.metadata?.tanstack?.finishReason;
  if (chunk.outcome?.type !== "interrupt") return;
  for (const { id, toolCallId } of chunk.outcome.interrupts) {
    if (toolCallId) updateToolCall(partial, toolCallId, { approvalId: id });
  }
}

/** Folds one stream chunk into the turn so far. */
export function foldChunk(partial: PartialTurn, chunk: StreamChunk): void {
  switch (chunk.type) {
    case "TEXT_MESSAGE_CONTENT":
      partial.text += chunk.delta;
      partial.answer += chunk.delta;
      return;
    case "TOOL_CALL_START":
      partial.answer = "";
      partial.toolCalls = [
        ...partial.toolCalls.filter((call) => call.id !== chunk.toolCallId),
        {
          id: chunk.toolCallId,
          name: chunk.toolCallName,
          arguments: {},
          state: "unresolved",
        },
      ];
      return;
    case "TOOL_CALL_END": {
      const { input } = chunk as { input?: unknown };
      if (isJsonObject(input)) {
        updateToolCall(partial, chunk.toolCallId, { arguments: input });
      }
      return;
    }
    case "TOOL_CALL_RESULT":
      partial.answer = "";
      foldToolResult(partial, chunk);
      return;
    case "RUN_FINISHED":
      foldRunFinished(partial, chunk as RunFinishedEvent);
      return;
    case "RUN_ERROR":
      partial.error = chunk.message;
      break;
  }
}

/** The calls that wait for the user's approval. */
export const pausedCalls = (partial: PartialTurn): ToolCall[] =>
  partial.toolCalls.filter(
    (call) => call.approvalId && call.state === "unresolved",
  );
