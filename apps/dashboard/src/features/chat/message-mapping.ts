import { compactMap, fromNullable } from "@onrails/maybe";
import { match } from "@onrails/pattern";
import type { ToolCall } from "@renkonos/core";
import type { UIMessage } from "@tanstack/ai";
import type { MessageDto } from "~/server/services";
import { HYDRATED_OUTPUT_MISSING } from "./tool-call-view";

type UIPart = UIMessage["parts"][number];

type CallOutcome = {
  output: unknown;
  error?: string;
  denied?: boolean;
};

const outcomeOf = (call: ToolCall): CallOutcome =>
  match(call.state ?? "unresolved")
    .returnType<CallOutcome>()
    .with("completed", () => ({ output: call.output ?? null }))
    .with("error", () => {
      const error = call.errorText ?? "The tool call failed.";
      return { output: { error }, error };
    })
    .with("denied", () => {
      const error = "User declined tool execution";
      return { output: { error }, error, denied: true };
    })
    .with("unresolved", () => ({
      output: { error: HYDRATED_OUTPUT_MISSING },
      error: HYDRATED_OUTPUT_MISSING,
    }))
    .exhaustive();

type PausedToolCall = ToolCall & { approvalId: string };

const isAwaitingAnswer = (
  call: ToolCall,
  status: MessageDto["status"],
): call is PausedToolCall =>
  status === "awaiting_approval" &&
  !!call.approvalId &&
  (call.state ?? "unresolved") === "unresolved";

/**
 * Rebuilds one persisted call as the live client leaves it: the call plus its
 * result, or the call alone while it waits for approval.
 */
function toolCallParts(call: ToolCall, status: MessageDto["status"]): UIPart[] {
  const base = {
    type: "tool-call" as const,
    id: call.id,
    name: call.name,
    arguments: JSON.stringify(call.arguments),
    input: call.arguments,
  };
  if (isAwaitingAnswer(call, status)) {
    return [
      {
        ...base,
        state: "approval-requested",
        approval: { id: call.approvalId, needsApproval: true },
      },
    ];
  }
  const { output, error, denied } = outcomeOf(call);
  return [
    { ...base, state: error ? "error" : "complete", output },
    {
      type: "tool-result",
      toolCallId: call.id,
      content: JSON.stringify(output),
      state: error ? "error" : "complete",
      ...(error ? { error } : {}),
      ...(denied ? { outcome: "denied" as const } : {}),
    },
  ];
}

/**
 * Converts a persisted `MessageDto` row into a UI message the chat client
 * takes as `initialMessages`.
 *
 * Mapping rules (kept deliberately narrow — we only persist what we render):
 *   - `role: "user" | "assistant" | "system"` flows through directly.
 *   - `role: "tool"` is squashed into the prior assistant turn by the loader
 *     (the client groups tool I/O under the originating assistant message), so
 *     we never emit a stand-alone tool UIMessage from this function.
 *   - `tool_calls` rows map straight from the persisted `ToolCallState`, so a
 *     reload replays what actually happened (see {@link toolCallParts}). Every
 *     mapping carries a *result*: a call without one reaches the model as an
 *     orphaned `tool_calls` entry, and Ollama's OpenAI-compatible endpoint then
 *     rejects *every* later turn in the conversation with "Tool results are
 *     missing for tool calls ...", permanently, since retrying resends the same
 *     broken history.
 *   - the row does not record how text and calls interleaved. The answer closes
 *     a turn, so the calls come first; only a call that waits for the user's
 *     answer comes after the text.
 *   - a row still in `awaiting_approval` re-emits `approval-requested`, so a
 *     refresh mid-pause rebuilds a card the user can still act on.
 *
 * Empty assistant placeholders (status === "streaming" with no content) are
 * dropped — they are runtime artifacts of the persistence boundary, not
 * something to surface as an empty bubble after refresh. A `status ===
 * "failed"` row is different: it's a real turn that errored out, and keeps its
 * reason in `metadata.error` instead of being dropped, so a failure stays visible
 * across reloads instead of making the conversation look like it just
 * stopped.
 */
export function dtoToUIMessage(dto: MessageDto): UIMessage | null {
  if (dto.role === "tool") return null;
  if (
    dto.role === "assistant" &&
    dto.status === "streaming" &&
    !dto.content &&
    !dto.toolCalls?.length
  ) {
    return null;
  }

  const isAssistant = dto.role === "assistant";
  const calls = isAssistant ? (dto.toolCalls ?? []) : [];
  const partsOf = (shown: ToolCall[]) =>
    shown.flatMap((call) => toolCallParts(call, dto.status));
  const parts: UIPart[] = [
    ...partsOf(calls.filter((call) => !isAwaitingAnswer(call, dto.status))),
    ...(dto.content ? [{ type: "text" as const, content: dto.content }] : []),
    ...partsOf(calls.filter((call) => isAwaitingAnswer(call, dto.status))),
  ];
  const metadata = {
    ...(dto.references?.length ? { references: dto.references } : {}),
    ...(isAssistant && dto.status === "failed"
      ? { error: dto.error ?? "This response failed." }
      : {}),
    ...(dto.usage ? { usage: dto.usage } : {}),
    ...(dto.model ? { model: dto.model } : {}),
  };
  const isShown =
    parts.length > 0 || "error" in metadata || "references" in metadata;

  return isShown
    ? {
        id: dto.id,
        role: dto.role,
        parts,
        ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
      }
    : null;
}

/** Map an ordered list of persisted messages to UIMessages, dropping nulls. */
export const dtosToUIMessages = (dtos: MessageDto[]): UIMessage[] =>
  compactMap(dtos, (dto) => fromNullable(dtoToUIMessage(dto)));
