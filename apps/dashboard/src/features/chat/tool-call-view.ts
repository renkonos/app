import type { ToolCallPart, ToolResultPart, UIMessage } from "@tanstack/ai";

/**
 * `error` marking a tool call whose real result we don't have, as opposed
 * to one that genuinely failed.
 */
export const HYDRATED_OUTPUT_MISSING =
  "Tool output was not retained; unavailable after reload.";

/** What the thread shows for one tool call. */
export type ToolCallView =
  | { state: "input-streaming" }
  | { state: "input-available" }
  | { state: "approval-requested"; approvalId: string }
  | { state: "output-available"; output: unknown }
  | { state: "output-error"; errorText: string }
  | { state: "output-denied" }
  | { state: "output-unavailable" };

const resultOf = (
  { parts }: UIMessage,
  { id }: ToolCallPart,
): ToolResultPart | undefined =>
  parts.find(
    (part): part is ToolResultPart =>
      part.type === "tool-result" && part.toolCallId === id,
  );

/**
 * Reads a call's state from the call and its result. The two are separate
 * parts of the message, and only the result tells a denied call from a failed
 * one.
 */
export function toolCallView(
  message: UIMessage,
  call: ToolCallPart,
): ToolCallView {
  if (call.state === "approval-requested" && call.approval) {
    return { state: "approval-requested", approvalId: call.approval.id };
  }
  const result = resultOf(message, call);
  // Its result arrives with the resumed run, so the user's answer counts first.
  if (result?.outcome === "denied" || call.approval?.approved === false) {
    return { state: "output-denied" };
  }
  if (call.state === "error" || result?.state === "error") {
    const errorText = result?.error ?? "The tool call failed.";
    return errorText === HYDRATED_OUTPUT_MISSING
      ? { state: "output-unavailable" }
      : { state: "output-error", errorText };
  }
  if (result || call.output !== undefined) {
    return { state: "output-available", output: call.output };
  }
  return call.state === "awaiting-input" || call.state === "input-streaming"
    ? { state: "input-streaming" }
    : { state: "input-available" };
}
