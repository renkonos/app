import { type MessageModel, MessageModelSchema } from "@renkonos/core";
import type { UIMessage } from "ai";

/**
 * Extracts per-message model attribution from a UIMessage's untyped
 * `metadata` bag. Both sources attach `{ model: MessageModel }` — the live
 * stream via `messageMetadata` on the start part, hydration via
 * `dtoToUIMessage` from the persisted row. Anything malformed degrades to
 * null (older rows predating attribution simply show no model).
 */
export function messageModel(message: UIMessage): MessageModel | null {
  const meta = message.metadata as { model?: unknown } | undefined;
  const parsed = MessageModelSchema.safeParse(meta?.model);
  return parsed.success ? parsed.data : null;
}
