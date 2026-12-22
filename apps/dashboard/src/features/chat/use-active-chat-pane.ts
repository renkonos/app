import type { ArtifactReference } from "@renkonos/core";
import type { UIMessage } from "@tanstack/ai";
import type { ChatClient } from "@tanstack/ai-client";
import { useRouter } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import { randomUuid } from "~/lib/random-uuid";
import { openApprovals } from "./chat-approval";
import { isLostRun } from "./chat-error-message";
import { getChatSession, syncChatSession } from "./chat-session-cache";
import {
  CHAT_TAB_CHANNEL,
  chatTabRunMessage,
  isRunStartedIn,
} from "./chat-tab-sync";
import { useActiveChatApproval } from "./use-active-chat-approval";
import { useActiveChatMessageActions } from "./use-active-chat-message-actions";
import { useIngestToolToastSync } from "./use-ingest-tool-toast-sync";

type UseActiveChatPaneArgs = {
  conversationId: string;
  workspaceId: string;
  initialMessages: UIMessage[];
};

/**
 * Dispatches a turn, attaching whichever artifacts the composer's `@` chips
 * named. Returns `false` when it did not take the text, so that the composer
 * keeps the draft.
 *
 * The attachment set is an argument rather than state here: the Lexical
 * composer holds the chips, so it is the only thing that can say what is
 * attached at the moment of send. Mirroring them into a second array up here
 * is what used to let the two drift apart.
 */
const useSend = (client: ChatClient, isBusy: boolean) =>
  useCallback(
    (text: string, references: ArtifactReference[] = []): boolean => {
      if (isBusy) return false;
      if (openApprovals(client.getMessages()).length > 0) {
        toast.info("Approve or deny the pending change first");
        return false;
      }
      void client.sendMessage({
        content: text,
        // The row takes this id, which is how a retry finds it again.
        id: randomUuid(),
        ...(references.length > 0 ? { metadata: { references } } : {}),
      });
      return true;
    },
    [client, isBusy],
  );

/** Answers again from the user message before `messageId`. */
const regenerateFrom = (
  client: ChatClient,
  messageId: string,
): Promise<void> => {
  const messages = client.getMessages();
  const index = messages.findIndex(({ id }) => id === messageId);
  // `reload` redoes the last user message, so a later exchange must go first.
  if (index >= 0 && index < messages.length - 1) {
    client.setMessagesManually(messages.slice(0, index + 1));
  }
  return client.reload();
};

/** Refetch route loader data once a turn settles from busy → ready, so the
 * persisted conversation (titles, finalized messages) re-hydrates. */
function useInvalidateOnTurnEnd(status: string): void {
  const router = useRouter();
  const prevStatus = useRef(status);
  useEffect(() => {
    const wasBusy =
      prevStatus.current === "streaming" || prevStatus.current === "submitted";
    if (wasBusy && status === "ready") {
      void router.invalidate();
    }
    prevStatus.current = status;
  }, [status, router]);
}

/** Joins a run that another tab starts in this conversation, and tells of ours. */
function useChatTabSync(
  client: ChatClient,
  conversationId: string,
  status: string,
): void {
  useEffect(() => {
    const channel = new BroadcastChannel(CHAT_TAB_CHANNEL);
    channel.onmessage = ({ data }: MessageEvent) => {
      if (isRunStartedIn(conversationId, data)) syncChatSession(client);
    };
    return () => channel.close();
  }, [client, conversationId]);

  useEffect(() => {
    // `submitted` is too early: the server does not know the run yet.
    if (status !== "streaming") return;
    const channel = new BroadcastChannel(CHAT_TAB_CHANNEL);
    channel.postMessage(chatTabRunMessage(conversationId));
    channel.close();
  }, [conversationId, status]);
}

export function useActiveChatPane({
  conversationId,
  workspaceId,
  initialMessages,
}: UseActiveChatPaneArgs) {
  // The cached client survives route unmount so SPA leave/return keeps the
  // in-flight stream + busy status. `initialMessages` are the first paint;
  // the sync below brings the client up to date.
  // biome-ignore lint/correctness/useExhaustiveDependencies: seed once per conversation
  const client = useMemo(
    () => getChatSession({ conversationId, workspaceId, initialMessages }),
    [conversationId, workspaceId],
  );

  const chat = useSyncExternalStore(
    client.subscribeSnapshot,
    client.getSnapshot,
    client.getSnapshot,
  );
  const messages = chat.messages as UIMessage[];

  const { status } = chat;
  const isBusy = status === "streaming" || status === "submitted";
  // A sync can recover while the old error is still on the client.
  const error = status === "error" ? chat.error : undefined;

  useEffect(() => syncChatSession(client), [client]);
  useChatTabSync(client, conversationId, status);
  useInvalidateOnTurnEnd(status);
  useIngestToolToastSync(messages);

  const send = useSend(client, isBusy);
  const handleApproval = useActiveChatApproval({
    conversationId,
    workspaceId,
    client,
  });
  const regenerate = useCallback(
    (messageId: string) => regenerateFrom(client, messageId),
    [client],
  );
  const { handleCopy, handleRegenerate } = useActiveChatMessageActions({
    regenerate,
  });

  // Re-run the last turn after a failed/aborted send, so a transient Ollama
  // network blip recovers without retyping the prompt.
  const retry = useCallback(() => {
    if (isBusy) return;
    if (isLostRun(error ?? null)) syncChatSession(client);
    else void client.reload();
  }, [client, error, isBusy]);

  return {
    messages,
    send,
    retry,
    stop: () => client.stop(),
    status,
    error,
    isBusy,
    handleApproval,
    handleCopy,
    handleRegenerate,
  };
}
