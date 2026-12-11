import { Chat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  type UIMessage,
} from "ai";
import { toast } from "sonner";

/**
 * Module-level Chat instances keyed by conversation id. Survives route
 * unmounts so an in-flight stream (and `status: streaming|submitted`)
 * keeps running when the user navigates away and back within the SPA.
 * Hard refresh still drops the cache — that path relies on DB status.
 */
const sessions = new Map<string, Chat<UIMessage>>();

/** Cap idle sessions so hopping through history doesn't retain forever. */
const MAX_IDLE_SESSIONS = 8;

const isIdle = (chat: Chat<UIMessage>): boolean =>
  chat.status === "ready" || chat.status === "error";

const pruneIdleSessions = (keepId: string): void => {
  if (sessions.size <= MAX_IDLE_SESSIONS) return;
  for (const [id, chat] of sessions) {
    if (id === keepId || !isIdle(chat)) continue;
    sessions.delete(id);
    if (sessions.size <= MAX_IDLE_SESSIONS) return;
  }
};

type GetChatSessionArgs = {
  conversationId: string;
  workspaceId: string;
  initialMessages: UIMessage[];
};

export function getChatSession({
  conversationId,
  workspaceId,
  initialMessages,
}: GetChatSessionArgs): Chat<UIMessage> {
  const existing = sessions.get(conversationId);
  if (existing) return existing;

  const transport = new DefaultChatTransport<UIMessage>({
    api: "/api/chat/stream",
    body: { conversationId, workspaceId },
  });

  const chat = new Chat<UIMessage>({
    id: conversationId,
    messages: initialMessages,
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onError: (err) => {
      toast.error("Chat error", {
        description: err.message ?? String(err),
      });
    },
  });
  sessions.set(conversationId, chat);
  pruneIdleSessions(conversationId);
  return chat;
}

/** Drop a session (e.g. conversation deleted). Stops any live stream. */
export function discardChatSession(conversationId: string): void {
  const chat = sessions.get(conversationId);
  if (!chat) return;
  void chat.stop();
  sessions.delete(conversationId);
}
