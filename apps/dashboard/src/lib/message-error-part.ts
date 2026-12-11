/**
 * Custom UIMessage data-part type surfacing a persisted `status: "failed"`
 * message row. Without this, a failed assistant turn (empty `content`, no
 * `toolCalls`) is indistinguishable from a `status: "streaming"` placeholder
 * and gets silently dropped on reload — the user sees the conversation just
 * stop, with no indication anything went wrong.
 */
export const MESSAGE_ERROR_PART = "data-messageError" as const;

export type MessageErrorPart = {
  type: typeof MESSAGE_ERROR_PART;
  data: { message: string };
};

export const messageErrorPart = (message: string): MessageErrorPart => ({
  type: MESSAGE_ERROR_PART,
  data: { message },
});

type TypedPart = { type: string };

/** True when a message part is a failed-turn error notice (for render matching). */
export const isMessageErrorPart = (part: TypedPart): part is MessageErrorPart =>
  part.type === MESSAGE_ERROR_PART &&
  typeof (part as MessageErrorPart).data?.message === "string";
