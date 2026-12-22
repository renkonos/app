import type { ModelMessage } from "@tanstack/ai";

/** The text of a model message; "" when it carries none. */
export const messageText = ({ content }: Pick<ModelMessage, "content">) =>
  typeof content === "string"
    ? content
    : (content ?? [])
        .map((part) => (part.type === "text" ? part.content : ""))
        .filter(Boolean)
        .join("\n");
