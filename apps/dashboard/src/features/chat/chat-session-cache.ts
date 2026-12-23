import type { UIMessage } from "@tanstack/ai";
import { ChatClient, fetchServerSentEvents } from "@tanstack/ai-client";
import { toast } from "sonner";
import {
  CONVERSATION_LOAD_FAILED,
  chatErrorMessage,
} from "./chat-error-message";
import { announceRun, RUN_ACCEPTED } from "./chat-tab-sync";

/**
 * Module-level chat clients keyed by conversation id. Survives route
 * unmounts so an in-flight stream (and `status: streaming|submitted`)
 * keeps running when the user navigates away and back within the SPA.
 * TanStack's own `useChat` stops tailing on unmount, hence the bare client.
 * A hard refresh drops the cache; `syncChatSession` then reads the saved
 * conversation and joins the run that is still going.
 */
const sessions = new Map<string, ChatClient>();

/** Cap idle sessions so hopping through history doesn't retain forever. */
const MAX_IDLE_SESSIONS = 8;

const dropSession = (id: string, client: ChatClient): void => {
  sessions.delete(id);
  client.dispose();
};

const pruneIdleSessions = (keepId: string): void => {
  if (sessions.size <= MAX_IDLE_SESSIONS) return;
  for (const [id, client] of sessions) {
    if (id === keepId || client.getIsLoading()) continue;
    dropSession(id, client);
    if (sessions.size <= MAX_IDLE_SESSIONS) return;
  }
};

const chatConnection = (workspaceId: string) => {
  const connection = fetchServerSentEvents(
    `/api/chat/stream?${new URLSearchParams({ workspaceId })}`,
    { cancelUrl: "/api/chat/cancel" },
  );
  const { hydrate } = connection;
  if (!hydrate) return connection;
  return {
    ...connection,
    // Named, because a retry must not run the turn again after this failure.
    hydrate: (...args: Parameters<typeof hydrate>) =>
      hydrate(...args).catch((cause: unknown) => {
        throw new Error(CONVERSATION_LOAD_FAILED, { cause });
      }),
  };
};

/**
 * Loads the saved conversation and joins its run, if there is one. A client
 * that already streams is up to date and stays as it is.
 */
export const syncChatSession = (client: ChatClient): void => {
  if (client.getIsLoading()) return;
  client.detach();
  client.attach();
};

type GetChatSessionArgs = {
  conversationId: string;
  workspaceId: string;
  initialMessages: UIMessage[];
};

/** One tab's client for a conversation, outside the cache. */
export const createChatClient = ({
  conversationId,
  workspaceId,
  initialMessages,
}: GetChatSessionArgs): ChatClient =>
  new ChatClient({
    threadId: conversationId,
    initialMessages,
    // The server holds the thread, so the client can load it and join its run.
    persistence: true,
    connection: chatConnection(workspaceId),
    forwardedProps: { workspaceId },
    // The client's status is no signal for this: a run resumed after an
    // approval adds to a message that exists, and never reads as `streaming`.
    onCustomEvent: (name) => {
      if (name === RUN_ACCEPTED) announceRun(conversationId);
    },
    onError: (err) => {
      toast.error("Chat error", { description: chatErrorMessage(err) });
    },
  });

export function getChatSession(args: GetChatSessionArgs): ChatClient {
  const { conversationId } = args;
  const existing = sessions.get(conversationId);
  if (existing) return existing;

  const client = createChatClient(args);
  sessions.set(conversationId, client);
  pruneIdleSessions(conversationId);
  return client;
}

/** Drop a session (e.g. conversation deleted). Stops any live stream. */
export function discardChatSession(conversationId: string): void {
  const client = sessions.get(conversationId);
  if (!client) return;
  client.stop();
  dropSession(conversationId, client);
}
