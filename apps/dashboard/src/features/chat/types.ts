/** URL search params for the chat route. */
export type ChatSearchParams = {
  conversation?: string;
  /** Artifact id to pre-attach as a reference (deep-link from a detail page). */
  ref?: string;
  /** First message to send on mount, seeded by a starter card. Consumed once. */
  prompt?: string;
};

export function parseChatSearchParams(
  s: Record<string, unknown>,
): ChatSearchParams {
  const c = s?.conversation;
  const ref = s?.ref;
  const prompt = s?.prompt;
  return {
    conversation: typeof c === "string" && c.length > 0 ? c : undefined,
    ref: typeof ref === "string" && ref.length > 0 ? ref : undefined,
    prompt:
      typeof prompt === "string" && prompt.length > 0 ? prompt : undefined,
  };
}

export type ChatLoaderDeps = {
  conversation: string | undefined;
  ref: string | undefined;
  prompt: string | undefined;
};

export const loaderDepsFromSearch = (
  search: ChatSearchParams,
): ChatLoaderDeps => ({
  conversation: search.conversation,
  ref: search.ref,
  prompt: search.prompt,
});
