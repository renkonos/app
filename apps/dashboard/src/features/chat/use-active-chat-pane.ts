import { useChat } from "@ai-sdk/react";
import type { ArtifactReference } from "@renkonos/core";
import { useRouter } from "@tanstack/react-router";
import type { UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { artifactReferencePart } from "~/lib/artifact-reference-part";
import { getChatSession } from "./chat-session-cache";
import {
  CHAT_TAB_CHANNEL,
  chatTabBusyMessage,
  isChatTabBusyMessage,
  remoteBusyForConversation,
} from "./chat-tab-sync";
import { useActiveChatApproval } from "./use-active-chat-approval";
import { useActiveChatMessageActions } from "./use-active-chat-message-actions";
import { useIngestToolToastSync } from "./use-ingest-tool-toast-sync";

type UseActiveChatPaneArgs = {
  conversationId: string;
  workspaceId: string;
  initialMessages: UIMessage[];
  /** Loader still sees `status: streaming` on an assistant row. */
  serverBusy?: boolean;
};

type SendTextMessage = { text: string };
type SendPartsMessage = { parts: UIMessage["parts"] };
type SendMessage = (message: SendTextMessage | SendPartsMessage) => unknown;

const POLL_IN_FLIGHT_MS = 2_000;

/**
 * Dispatches a turn, attaching whichever artifacts the composer's `@` chips
 * named as reference data parts ahead of the text.
 *
 * The attachment set is an argument rather than state here: the Lexical
 * composer holds the chips, so it is the only thing that can say what is
 * attached at the moment of send. Mirroring them into a second array up here
 * is what used to let the two drift apart.
 */
const useSendWithReferences = (sendMessage: SendMessage) =>
  useCallback(
    (text: string, references: ArtifactReference[] = []) => {
      if (references.length === 0) {
        void sendMessage({ text });
        return;
      }
      const parts = [
        ...references.map(artifactReferencePart),
        { type: "text" as const, text },
      ] as unknown as UIMessage["parts"];
      void sendMessage({ parts });
    },
    [sendMessage],
  );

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

/**
 * Hard-refresh / orphaned-stream / remote-tab path: poll the loader while
 * something else says the turn is open and this tab has no live Chat status.
 */
function usePollWhileExternallyBusy(
  externallyBusy: boolean,
  chatBusy: boolean,
): void {
  const router = useRouter();
  useEffect(() => {
    if (!externallyBusy || chatBusy) return;
    const id = window.setInterval(() => {
      void router.invalidate();
    }, POLL_IN_FLIGHT_MS);
    return () => window.clearInterval(id);
  }, [externallyBusy, chatBusy, router]);
}

/**
 * Broadcast local busy; listen for other tabs on the same conversation.
 * Returns true when a peer tab is streaming this conversation.
 */
function useChatTabBusySync(
  conversationId: string,
  localBusy: boolean,
): boolean {
  const [remoteBusy, setRemoteBusy] = useState(false);

  useEffect(() => {
    setRemoteBusy(false);
    const channel = new BroadcastChannel(CHAT_TAB_CHANNEL);
    const onMessage = (ev: MessageEvent) => {
      if (!isChatTabBusyMessage(ev.data)) return;
      setRemoteBusy((prev) =>
        remoteBusyForConversation(conversationId, ev.data, prev),
      );
    };
    channel.addEventListener("message", onMessage);
    return () => {
      channel.removeEventListener("message", onMessage);
      channel.close();
    };
  }, [conversationId]);

  useEffect(() => {
    const channel = new BroadcastChannel(CHAT_TAB_CHANNEL);
    channel.postMessage(chatTabBusyMessage(conversationId, localBusy));
    return () => {
      // Clear sticky busy if this tab owned the stream and unmounts / settles.
      if (localBusy) {
        channel.postMessage(chatTabBusyMessage(conversationId, false));
      }
      channel.close();
    };
  }, [conversationId, localBusy]);

  return remoteBusy;
}

export function useActiveChatPane({
  conversationId,
  workspaceId,
  initialMessages,
  serverBusy = false,
}: UseActiveChatPaneArgs) {
  // Cached Chat survives route unmount so SPA leave/return keeps the
  // in-flight stream + busy status. `initialMessages` only seed on first
  // create for this conversation id.
  // biome-ignore lint/correctness/useExhaustiveDependencies: seed once per conversation
  const session = useMemo(
    () => getChatSession({ conversationId, workspaceId, initialMessages }),
    [conversationId, workspaceId],
  );

  const chat = useChat<UIMessage>({ chat: session });

  const send = useSendWithReferences(
    chat.sendMessage as unknown as SendMessage,
  );

  const chatBusy = chat.status === "streaming" || chat.status === "submitted";
  const remoteBusy = useChatTabBusySync(conversationId, chatBusy);
  const externallyBusy = serverBusy || remoteBusy;
  const isBusy = chatBusy || externallyBusy;
  // MessageList keys Thinking off ChatStatus; synthesize submitted when
  // only DB / another tab says the turn is still open.
  const status = chatBusy
    ? chat.status
    : externallyBusy
      ? "submitted"
      : chat.status;

  useInvalidateOnTurnEnd(chat.status);
  usePollWhileExternallyBusy(externallyBusy, chatBusy);
  useIngestToolToastSync(chat.messages);

  const handleApproval = useActiveChatApproval({
    conversationId,
    workspaceId,
    addToolApprovalResponse: chat.addToolApprovalResponse,
  });
  const { handleCopy, handleRegenerate } = useActiveChatMessageActions({
    regenerate: chat.regenerate,
  });

  // Re-run the last turn after a failed/aborted send. No-arg `regenerate`
  // re-generates the last assistant message from the existing history, so a
  // transient Ollama network blip recovers without retyping the prompt.
  const retry = useCallback(() => {
    if (isBusy) return;
    void chat.regenerate();
  }, [chat, isBusy]);

  return {
    messages: chat.messages,
    send,
    retry,
    stop: chat.stop,
    status,
    error: chat.error,
    isBusy,
    handleApproval,
    handleCopy,
    handleRegenerate,
  };
}
