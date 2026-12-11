import {
  collectCitationTargets,
  type JsonObject,
  type JsonValue,
  type ToolCall,
} from "@renkonos/core";
import type { TextStreamPart, ToolSet } from "ai";

/**
 * The turn's view of what the model has emitted so far, folded from the
 * stream rather than from `onFinish`'s event: the stream is the only view
 * that also covers the cancelled and errored paths, and the only one carrying
 * each call's *result*, which is what lets a reload replay real tool cards.
 */

export type StaticToolCallLike = {
  toolCallId: string;
  toolName: string;
  input: unknown;
};

export const isJsonObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Tool inputs already passed through Zod validation in the wrapping layer, so
 * they are JSON-shaped by construction. We narrow the type rather than
 * re-cloning (the previous `JSON.parse(JSON.stringify(...))` was both a hot
 * path and incorrect — `Record<string, never>` is uninhabited).
 */
export function mapStaticToolCalls(
  calls: ReadonlyArray<StaticToolCallLike> | undefined,
): ToolCall[] | null {
  if (!calls || calls.length === 0) return null;
  return calls.map<ToolCall>((c) => ({
    id: c.toolCallId,
    name: c.toolName,
    arguments: isJsonObject(c.input) ? c.input : {},
  }));
}

/**
 * Text and tool calls seen on the wire so far, accumulated from the stream
 * rather than from `onFinish`'s event: the stream is the only view that also
 * covers the cancelled and errored paths, and the only one carrying each
 * call's *result*, which is what lets a reload replay real tool cards.
 */
export type PartialTurn = {
  text: string;
  toolCalls: ToolCall[];
  /**
   * Artifact/chunk pairs this turn's tool results actually surfaced, keyed by
   * `citationKey`. Collected here, off the full result, because the copy kept
   * on `toolCalls` is truncated past `MAX_PERSISTED_TOOL_OUTPUT_CHARS` — and
   * a big search is exactly the turn with the most to cite.
   */
  citationTargets: Set<string>;
};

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

const toErrorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Folds a terminal event onto the call it belongs to, keyed by id. An approval
 * resume streams results for calls whose `tool-call` part belonged to the
 * *previous* request, so an unmatched id is recorded rather than dropped —
 * every terminal part carries `toolName`, so the entry is still nameable.
 */
/** Identity of a tool call, as carried by every part that references one. */
type ToolCallRef = Pick<ToolCall, "id" | "name">;

export function settleToolCall(
  partial: PartialTurn,
  call: ToolCallRef,
  settled: Omit<Partial<ToolCall>, "id" | "name">,
): void {
  const index = partial.toolCalls.findIndex((c) => c.id === call.id);
  const existing = partial.toolCalls[index];
  if (!existing) {
    partial.toolCalls.push({ ...call, arguments: {}, ...settled });
    return;
  }
  partial.toolCalls[index] = { ...existing, ...settled };
}

/**
 * Records what the call's *untruncated* result entitles the model to cite,
 * pairing the result with the call's own input (an `artifact_get_chunks`
 * result names its chunks but not their artifact).
 */
function recordCitationTargets(
  partial: PartialTurn,
  toolCallId: string,
  output: unknown,
): void {
  const call = partial.toolCalls.find((c) => c.id === toolCallId);
  for (const target of collectCitationTargets(call?.arguments ?? {}, output)) {
    partial.citationTargets.add(target);
  }
}

/** Folds one stream part into the turn's accumulated text and tool calls. */
export function accumulatePart(
  partial: PartialTurn,
  part: TextStreamPart<ToolSet>,
): void {
  switch (part.type) {
    case "text-delta":
      partial.text += part.text;
      return;
    case "tool-call":
      partial.toolCalls.push({
        id: part.toolCallId,
        name: part.toolName,
        arguments: isJsonObject(part.input) ? part.input : {},
        state: "unresolved",
      });
      return;
    case "tool-result":
      recordCitationTargets(partial, part.toolCallId, part.output);
      settleToolCall(partial, toCallRef(part), {
        state: "completed",
        output: boundPersistedOutput(part.output),
      });
      return;
    case "tool-error":
      settleToolCall(partial, toCallRef(part), {
        state: "error",
        errorText: toErrorText(part.error),
      });
      return;
    case "tool-output-denied":
      settleToolCall(partial, toCallRef(part), { state: "denied" });
      break;
  }
}

type ToolCallIdentityPart = { toolCallId: string; toolName: string };

export const toCallRef = (part: ToolCallIdentityPart): ToolCallRef => ({
  id: part.toolCallId,
  name: part.toolName,
});
