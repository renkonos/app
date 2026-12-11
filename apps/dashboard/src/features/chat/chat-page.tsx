import { Button, IconAction } from "@renkonos/ui";
import { useNavigate } from "@tanstack/react-router";
import type { UIMessage } from "ai";
import { MessageSquare, PanelLeftIcon, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useShellView } from "~/layout/shell/workbench-views";
import { useAppState } from "~/providers/app-state";
import { ActiveChatPane } from "./active-chat-pane";
import {
  ConversationHistorySheet,
  ConversationListBody,
  type ConversationListProps,
  conversationTitle,
} from "./conversation-list";
import { EmptyChatPane } from "./empty-chat-pane";
import { hasInFlightAssistantTurn } from "./in-flight-turn";
import type { ChatLoaderData } from "./load-chat-data";
import { dtosToUIMessages } from "./message-mapping";
import type { ChatSearchParams } from "./types";
import { useChatPageActions } from "./use-chat-page-actions";

export type ChatPageProps = {
  loaderData: ChatLoaderData;
  search: ChatSearchParams;
};

type MobileHistoryBarProps = {
  title: string;
  onOpenHistory: () => void;
};

/** Compact top bar shown below md; opens the conversation drawer. */
const MobileHistoryBar = ({ title, onOpenHistory }: MobileHistoryBarProps) => (
  <div className="flex items-center gap-2 border-b border-border/60 bg-background/80 px-3 py-2 backdrop-blur md:hidden">
    <Button
      size="icon-sm"
      variant="ghost"
      onClick={onOpenHistory}
      aria-label="Open conversation history"
    >
      <PanelLeftIcon />
    </Button>
    <span className="truncate text-sm font-medium">{title}</span>
  </div>
);

type ChatPaneProps = {
  activeId: string | undefined;
  workspaceId: string;
  initialMessages: UIMessage[];
  serverBusy: boolean;
  loaderData: ChatLoaderData;
  initialPrompt: string | undefined;
  isCreating: boolean;
  onNewChat: (seedPrompt?: string) => void;
};

/** The active conversation, or the empty state when none is selected. */
const ChatPane = ({
  activeId,
  workspaceId,
  initialMessages,
  serverBusy,
  loaderData,
  initialPrompt,
  isCreating,
  onNewChat,
}: ChatPaneProps) =>
  !activeId ? (
    <EmptyChatPane
      modelInfo={loaderData.modelInfo}
      completionModels={loaderData.completionModels}
      starterContext={loaderData.starterContext}
      isCreating={isCreating}
      onNewChat={onNewChat}
    />
  ) : (
    <ActiveChatPane
      key={activeId}
      conversationId={activeId}
      workspaceId={workspaceId}
      initialMessages={initialMessages}
      serverBusy={serverBusy}
      modelInfo={loaderData.modelInfo}
      completionModels={loaderData.completionModels}
      starterContext={loaderData.starterContext}
      initialReferences={loaderData.initialReferences}
      initialPrompt={initialPrompt}
      voiceEnabled={loaderData.voiceEnabled}
      dictationEnabled={loaderData.dictationEnabled}
      onNewChat={onNewChat}
    />
  );

const useLoaderChatView = (active: ChatLoaderData["active"]) =>
  useMemo(
    () =>
      !active
        ? { initialMessages: [] as UIMessage[], serverBusy: false }
        : {
            initialMessages: dtosToUIMessages(active.messages),
            serverBusy: hasInFlightAssistantTurn(active.messages),
          },
    [active],
  );

function useConversationsShellView(listProps: ConversationListProps) {
  const view = useMemo(
    () => ({
      title: "Conversations",
      icon: <MessageSquare className="size-3.5 shrink-0" aria-hidden />,
      actions: (
        <IconAction
          label="New conversation"
          onClick={() => listProps.onCreate()}
          disabled={listProps.isCreating}
        >
          <Plus className="size-3.5" />
        </IconAction>
      ),
      body: (
        <div data-testid="conversation-list" className="flex h-full flex-col">
          <ConversationListBody {...listProps} />
        </div>
      ),
    }),
    [listProps],
  );
  useShellView("conversations", view);
}

export function ChatPage({ loaderData, search }: ChatPageProps) {
  const { workspaceId } = useAppState();
  const navigate = useNavigate();
  const { activeId, creating, conversations, onCreate, onDelete } =
    useChatPageActions(workspaceId, search, loaderData.conversations);
  const { initialMessages, serverBusy } = useLoaderChatView(loaderData.active);
  const [historyOpen, setHistoryOpen] = useState(false);

  // The active pane seeds its pending references and its starter prompt from
  // the deep-link on mount; drop `?ref=` / `?prompt=` afterward so a refresh
  // doesn't re-attach or re-send an already-handled one. The pane keeps its
  // seeded state across this URL change.
  useEffect(() => {
    if (!search.ref && !search.prompt) return;
    void navigate({
      to: "/w/$workspaceId/chat",
      params: { workspaceId },
      search: (prev) => ({ ...prev, ref: undefined, prompt: undefined }),
      replace: true,
    });
  }, [search.ref, search.prompt, navigate, workspaceId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the mobile drawer when the active conversation changes
  useEffect(() => {
    setHistoryOpen(false);
  }, [activeId]);

  const conversationListProps = useMemo(
    () => ({
      conversations,
      activeId,
      isCreating: creating,
      onCreate,
      onDelete,
    }),
    [conversations, activeId, creating, onCreate, onDelete],
  );
  useConversationsShellView(conversationListProps);

  const activeTitle = conversationTitle(
    conversations.find((c) => c.id === activeId),
  );

  return (
    <>
      <div className="flex h-full flex-col overflow-hidden">
        <MobileHistoryBar
          title={activeTitle}
          onOpenHistory={() => setHistoryOpen(true)}
        />

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <ChatPane
            activeId={activeId}
            workspaceId={workspaceId}
            initialMessages={initialMessages}
            serverBusy={serverBusy}
            loaderData={loaderData}
            initialPrompt={search.prompt}
            isCreating={creating}
            onNewChat={onCreate}
          />
        </div>
      </div>

      <ConversationHistorySheet
        {...conversationListProps}
        open={historyOpen}
        onOpenChange={setHistoryOpen}
      />
    </>
  );
}
