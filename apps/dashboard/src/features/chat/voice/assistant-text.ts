import type { UIMessage } from "@tanstack/ai";

/** Concatenate the text parts of a message — the spoken/copyable content. */
export const extractAssistantText = (message: UIMessage): string =>
  message.parts
    .map((p) => (p.type === "text" ? p.content : ""))
    .filter(Boolean)
    .join("\n")
    .trim();
