/**
 * Human-facing copy for a chat turn failure. Transient connectivity errors
 * to the model (Ollama dropping a connection, a flaky network) surface as
 * `TypeError: Failed to fetch` / `NetworkError` — cryptic on their own — so
 * we rewrite those into actionable guidance and leave everything else as-is.
 */
type ChatErrorLike = { message?: string } | null;

export function chatErrorMessage(error: ChatErrorLike): string {
  const raw = error?.message?.trim() || "Something went wrong.";
  return isNetworkError(raw)
    ? "Couldn't reach the model. Check that Ollama is running, then retry."
    : raw;
}

function isNetworkError(message: string): boolean {
  return /failed to fetch|networkerror|network error|err_|load failed|connection|econnrefused|fetch failed/i.test(
    message,
  );
}
