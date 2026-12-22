type ChatErrorLike = { message?: string } | null;

/** Thrown when the saved conversation could not be read. */
export const CONVERSATION_LOAD_FAILED = "Could not load this conversation.";

/**
 * True when this tab lost the run, and not when the run itself failed. The
 * server can still hold a finished answer then, so a retry has to load the
 * conversation again and must not run the turn again.
 */
export const isLostRun = (error: ChatErrorLike): boolean =>
  /memory stream run|durable run|response body read failed|unterminated trailing data|could not load this conversation/i.test(
    error?.message ?? "",
  );

/**
 * Human-facing copy for a chat turn failure. Transient connectivity errors
 * to the model (Ollama dropping a connection, a flaky network) surface as
 * `TypeError: Failed to fetch` / `NetworkError` — cryptic on their own — so
 * we rewrite those into actionable guidance and leave everything else as-is.
 */
export function chatErrorMessage(error: ChatErrorLike): string {
  const raw = error?.message?.trim() || "Something went wrong.";
  if (isLostRun(error)) {
    return "Lost the connection to this conversation. Retry to load what was saved.";
  }
  if (raw.startsWith("HTTP error! status: 409")) {
    return "This conversation is already answering, maybe in another tab. Wait for it to finish, then retry.";
  }
  return isNetworkError(raw)
    ? "Couldn't reach the model. Check that Ollama is running, then retry."
    : raw;
}

function isNetworkError(message: string): boolean {
  return /failed to fetch|networkerror|network error|err_|load failed|connection|econnrefused|fetch failed/i.test(
    message,
  );
}
