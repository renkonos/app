import { compactMap, fromNullable } from "@onrails/maybe";
import { match } from "@onrails/pattern";
import type { ToolCall } from "@renkonos/core";
import type { UIMessage } from "ai";
import { artifactReferencePart } from "~/lib/artifact-reference-part";
import { messageErrorPart } from "~/lib/message-error-part";
import type { MessageDto } from "~/server/services";

/**
 * `errorText` marking a tool call whose real result we don't have, as opposed
 * to one that genuinely failed. The renderer matches on this exact string, so
 * it lives here next to the only code that produces it.
 */
export const HYDRATED_OUTPUT_MISSING =
  "Tool output was not retained; unavailable after reload.";

type UIPart = UIMessage["parts"][number];

/**
 * Bridges a runtime tool name into the SDK's `tool-${ToolName}` template
 * literal union, which can't be expressed for a name only known at runtime.
 */
const asPart = (part: object): UIPart => part as unknown as UIPart;

/** Rebuilds one persisted call as a terminal (or actionable) tool part. */
function toolCallPart(call: ToolCall, status: MessageDto["status"]): UIPart {
  const base = {
    type: `tool-${call.name}`,
    toolCallId: call.id,
    input: call.arguments,
  };
  return status === "awaiting_approval" && call.approvalId
    ? asPart({
        ...base,
        state: "approval-requested",
        approval: { id: call.approvalId },
      })
    : match(call.state ?? "unresolved")
        .returnType<UIPart>()
        .with("completed", () =>
          asPart({
            ...base,
            state: "output-available",
            output: call.output ?? null,
          }),
        )
        .with("error", () =>
          asPart({
            ...base,
            state: "output-error",
            errorText: call.errorText ?? "The tool call failed.",
          }),
        )
        .with("denied", () => asPart({ ...base, state: "output-denied" }))
        .with("unresolved", () =>
          asPart({
            ...base,
            state: "output-error",
            errorText: HYDRATED_OUTPUT_MISSING,
          }),
        )
        .exhaustive();
}

/**
 * Converts a persisted `MessageDto` row into a UI message the AI SDK's
 * `useChat` understands as `initialMessages`.
 *
 * Mapping rules (kept deliberately narrow — we only persist what we render):
 *   - `role: "user" | "assistant" | "system"` flows through directly.
 *   - `role: "tool"` is squashed into the prior assistant turn by the loader
 *     (the SDK groups tool I/O under the originating assistant message), so
 *     we never emit a stand-alone tool UIMessage from this function.
 *   - `tool_calls` rows map straight from the persisted `ToolCallState`, so a
 *     reload replays what actually happened (see {@link toolCallPart}). Every
 *     mapping lands on a *terminal* part: a call with no paired result is
 *     forwarded by `convertToModelMessages` as an orphaned `tool_calls` entry,
 *     and Ollama's OpenAI-compatible endpoint then rejects *every* later turn
 *     in the conversation with "Tool results are missing for tool calls ...",
 *     permanently, since retrying resends the same broken history.
 *   - a row still in `awaiting_approval` re-emits `approval-requested`, so a
 *     refresh mid-pause rebuilds a card the user can still act on.
 *
 * Empty assistant placeholders (status === "streaming" with no content) are
 * dropped — they are runtime artifacts of the persistence boundary, not
 * something to surface as an empty bubble after refresh. A `status ===
 * "failed"` row is different: it's a real turn that errored out, and gets a
 * `messageErrorPart` instead of being dropped, so a failure stays visible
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

  const parts: UIMessage["parts"] = [];
  if (dto.references?.length) {
    for (const ref of dto.references) {
      parts.push(
        artifactReferencePart(ref) as unknown as UIMessage["parts"][number],
      );
    }
  }
  if (dto.content) {
    parts.push({ type: "text", text: dto.content, state: "done" });
  }
  if (dto.role === "assistant" && dto.status === "failed") {
    parts.push(
      messageErrorPart(
        dto.error ?? "This response failed.",
      ) as unknown as UIMessage["parts"][number],
    );
  }
  if (dto.role === "assistant" && dto.toolCalls?.length) {
    for (const call of dto.toolCalls) {
      parts.push(toolCallPart(call, dto.status));
    }
  }

  if (parts.length === 0) return null;

  const metadata = {
    ...(dto.usage ? { usage: dto.usage } : {}),
    ...(dto.model ? { model: dto.model } : {}),
  };

  return {
    id: dto.id,
    role: dto.role,
    parts,
    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
  } as UIMessage;
}

/** Map an ordered list of persisted messages to UIMessages, dropping nulls. */
export const dtosToUIMessages = (dtos: MessageDto[]): UIMessage[] =>
  compactMap(dtos, (dto) => fromNullable(dtoToUIMessage(dto)));
