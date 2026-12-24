import { Button, IconAction } from "@renkonos/ui";
import type { UIMessage } from "@tanstack/ai";
import { useNavigate } from "@tanstack/react-router";
import { History, MessageSquare, Plus } from "lucide-react";
import { type ComponentProps, useEffect, useMemo, useState } from "react";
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
  isCreating: boolean;
  onOpenHistory: () => void;
  onNewChat: () => void;
};

/** Below md, what the side panel does: which chat this is, and the others. */
const MobileHistoryBar = ({
  title,
  isCreating,
  onOpenHistory,
  onNewChat,
}: MobileHistoryBarProps) => (
  <div className="flex items-center gap-1 px-1.5 py-1 md:hidden">
    <Button
      size="icon"
      variant="ghost"
      onClick={onOpenHistory}
      aria-label="Open conversation history"
      className="size-11 text-muted-foreground"
    >
      <History />
    </Button>
    <span className="min-w-0 flex-1 truncate text-center text-sm font-medium">
      {title}
    </span>
    <Button
      size="icon"
      variant="ghost"
      onClick={onNewChat}
      disabled={isCreating}
      aria-label="New conversation"
      className="size-11 text-muted-foreground"
    >
      <Plus />
    </Button>
  </div>
);

type ChatPaneProps = {
  activeId: string | undefined;
  workspaceId: string;
  initialMessages: UIMessage[];
  loaderData: ChatLoaderData;
  initialPrompt: string | undefined;
  isCreating: boolean;
  onNewChat: ComponentProps<typeof EmptyChatPane>["onNewChat"];
};

/** The active conversation, or the empty state when none is selected. */
const ChatPane = ({
  activeId,
  workspaceId,
  initialMessages,
  loaderData,
  initialPrompt,
  isCreating,
  onNewChat,
}: ChatPaneProps) =>
  !activeId ? (
    <EmptyChatPane
      workspaceId={workspaceId}
      initialReferences={loaderData.initialReferences}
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

const useInitialMessages = (active: ChatLoaderData["active"]): UIMessage[] =>
  useMemo(() => dtosToUIMessages(active?.messages ?? []), [active]);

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
  const initialMessages = useInitialMessages(loaderData.active);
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
          isCreating={creating}
          onOpenHistory={() => setHistoryOpen(true)}
          onNewChat={() => onCreate()}
        />

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <ChatPane
            activeId={activeId}
            workspaceId={workspaceId}
            initialMessages={initialMessages}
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
