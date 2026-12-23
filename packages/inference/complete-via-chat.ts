import type { InferenceProvider } from "./provider";

/** `complete()` for a provider whose completions are one-message chats. */
export const completeViaChat =
  (provider: Pick<InferenceProvider, "chat">): InferenceProvider["complete"] =>
  (prompt, options) =>
    provider
      .chat([{ role: "user", content: prompt }], options)
      .map((response) => response.content);
