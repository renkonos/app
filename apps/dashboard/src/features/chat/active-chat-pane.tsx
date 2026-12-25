import type { ArtifactReference } from "@renkonos/core";
import {
  cn,
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
  PodcastIcon,
  SystemMessage,
} from "@renkonos/ui";
import type { UIMessage } from "@tanstack/ai";
import { Gauge } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useShellView } from "~/layout/shell/workbench-views";
import type { AgentModelInfoDto, LlmModelDto } from "~/server/services";
import { ChatContextPanel } from "./chat-context-panel";
import { chatErrorMessage } from "./chat-error-message";
import { ChatStarters, ChatStartHeading } from "./chat-start";
import { Composer } from "./composer/composer-client";
import {
  ContextUsageDetails,
  ContextUsageGauge,
  contextUsageSummary,
} from "./context-usage-panel";
import type { StarterContext } from "./load-chat-data";
import { MessageList, type MessageListProps } from "./message-list";
import { conversationSources } from "./message-usage";
import { ModelPicker } from "./model-picker";
import { StudioPanelBody, StudioPopover } from "./studio/studio-popover";
import { useActiveChatPane } from "./use-active-chat-pane";
import { useChatVoice } from "./voice/use-chat-voice";
import { isDictationSupported } from "./voice/use-dictation";

type ActiveChatPaneProps = {
  conversationId: string;
  workspaceId: string;
  initialMessages: UIMessage[];
  modelInfo: AgentModelInfoDto;
  completionModels: LlmModelDto[];
  starterContext: StarterContext;
  initialReferences: ArtifactReference[];
  /** Starter prompt carried over from the chat-level empty state; sent once. */
  initialPrompt?: string;
  voiceEnabled: boolean;
  dictationEnabled: boolean;
  /** Backs the composer's `/new-chat` command. */
  onNewChat: () => void;
};

type ChatErrorBannerProps = {
  error: { message?: string } | null | undefined;
  isBusy: boolean;
  onRetry: () => void;
};

/** Failed/aborted turn banner with a one-click retry of the last turn. */
function ChatErrorBanner({ error, isBusy, onRetry }: ChatErrorBannerProps) {
  if (!error) return null;
  return (
    <SystemMessage
      variant="error"
      fill
      cta={isBusy ? undefined : { label: "Retry", onClick: onRetry }}
    >
      {chatErrorMessage(error)}
    </SystemMessage>
  );
}

type ChatPaneState = ReturnType<typeof useActiveChatPane>;

type ConversationThreadProps = Pick<MessageListProps, "voice"> & {
  pane: ChatPaneState;
};

/** Scrollable message thread plus scroll button. */
const ConversationThread = ({ pane, voice }: ConversationThreadProps) => (
  <MessageScrollerProvider defaultScrollPosition="end">
    <MessageScroller className="min-h-0 flex-1">
      <MessageScrollerViewport>
        <MessageScrollerContent className="mx-auto w-full max-w-192 px-4 py-6">
          <MessageList
            messages={pane.messages}
            status={pane.status}
            onApproval={pane.handleApproval}
            onCopy={pane.handleCopy}
            onRegenerate={pane.handleRegenerate}
            voice={voice}
          />
        </MessageScrollerContent>
      </MessageScrollerViewport>
      <MessageScrollerButton direction="end" />
    </MessageScroller>
  </MessageScrollerProvider>
);

type ComposerDockProps = {
  workspaceId: string;
  conversationId: string;
  pane: ChatPaneState;
  modelInfo: AgentModelInfoDto;
  completionModels: LlmModelDto[];
  starterContext: StarterContext;
  initialReferences: ArtifactReference[];
  voiceControls: ReactNode;
  dictationEnabled: boolean;
  onNewChat: () => void;
};

/** Floating multi-section composer under the thread. */
function ComposerDock({
  workspaceId,
  conversationId,
  pane,
  modelInfo,
  completionModels,
  starterContext,
  initialReferences,
  voiceControls,
  dictationEnabled,
  onNewChat,
}: ComposerDockProps) {
  const { messages, isBusy, error } = pane;
  const [contextOpen, setContextOpen] = useState(false);
  const contextUsage = contextUsageSummary({
    messages,
    contextLength: modelInfo.contextLength,
    contextWindowSource: modelInfo.contextWindowSource,
  });

  return (
    <div className="px-4 pb-4">
      <div className="mx-auto flex w-full max-w-184 flex-col gap-2">
        <ChatErrorBanner error={error} isBusy={isBusy} onRetry={pane.retry} />
        <Composer
          onSend={(draft) => pane.send(draft.text, draft.references)}
          onStop={pane.stop}
          isBusy={isBusy}
          workspaceId={workspaceId}
          starterContext={starterContext}
          initialReferences={initialReferences}
          onNewChat={onNewChat}
          headerSlot={
            contextUsage && contextOpen ? (
              <ContextUsageDetails
                summary={contextUsage}
                onClose={() => setContextOpen(false)}
              />
            ) : null
          }
          modelSlot={
            <ModelPicker
              modelInfo={modelInfo}
              completionModels={completionModels}
            />
          }
          trailingSlot={
            <>
              {contextUsage && (
                <ContextUsageGauge
                  summary={contextUsage}
                  open={contextOpen}
                  onToggle={() => setContextOpen((open) => !open)}
                />
              )}
              <StudioPopover
                workspaceId={workspaceId}
                conversationId={conversationId}
              />
              {voiceControls}
            </>
          }
          enableDictation={dictationEnabled}
          {...(messages.length > 0 ? { placeholder: "Add a follow-up" } : {})}
        />
      </div>
    </div>
  );
}

type ChatSecondaryViewsArgs = {
  readonly workspaceId: string;
  readonly conversationId: string;
  readonly messages: UIMessage[];
  readonly modelInfo: AgentModelInfoDto;
};

function useChatSecondaryViews({
  workspaceId,
  conversationId,
  messages,
  modelInfo,
}: ChatSecondaryViewsArgs) {
  const contextUsage = useMemo(
    () =>
      contextUsageSummary({
        messages,
        contextLength: modelInfo.contextLength,
        contextWindowSource: modelInfo.contextWindowSource,
      }),
    [messages, modelInfo.contextLength, modelInfo.contextWindowSource],
  );
  const sources = useMemo(() => conversationSources(messages), [messages]);

  const contextView = useMemo(
    () => ({
      title: "Context & Sources",
      icon: <Gauge className="size-3.5 shrink-0" aria-hidden />,
      body: (
        <ChatContextPanel
          workspaceId={workspaceId}
          summary={contextUsage}
          sources={sources}
        />
      ),
    }),
    [workspaceId, contextUsage, sources],
  );

  const studioView = useMemo(
    () => ({
      title: "Studio",
      icon: <PodcastIcon className="size-3.5 shrink-0" aria-hidden />,
      body: (
        <div className="p-3">
          <StudioPanelBody
            workspaceId={workspaceId}
            conversationId={conversationId}
          />
        </div>
      ),
    }),
    [workspaceId, conversationId],
  );

  useShellView("chatContext", contextView);
  useShellView("chatStudio", studioView);
}

type SeededTurn = Pick<
  ActiveChatPaneProps,
  "initialMessages" | "initialPrompt" | "initialReferences"
>;

/** Sends the message that opened this conversation from the start screen. */
function useSeededTurn(
  { initialMessages, initialPrompt, initialReferences }: SeededTurn,
  send: ChatPaneState["send"],
) {
  const seededRef = useRef(initialMessages.length > 0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: fire once per conversation, not on every `send` identity change
  useEffect(() => {
    if (!initialPrompt || seededRef.current) return;
    seededRef.current = true;
    send(initialPrompt, initialReferences);
  }, [initialPrompt]);
}

export function ActiveChatPane({
  conversationId,
  workspaceId,
  initialMessages,
  modelInfo,
  completionModels,
  starterContext,
  initialReferences,
  initialPrompt,
  voiceEnabled,
  dictationEnabled,
  onNewChat,
}: ActiveChatPaneProps) {
  const pane = useActiveChatPane({
    conversationId,
    workspaceId,
    initialMessages,
  });
  const { messageVoice, voiceControls } = useChatVoice({
    enabled: voiceEnabled,
    messages: pane.messages,
    status: pane.status,
  });

  useChatSecondaryViews({
    workspaceId,
    conversationId,
    messages: pane.messages,
    modelInfo,
  });

  useSeededTurn(
    { initialMessages, initialPrompt, initialReferences },
    pane.send,
  );

  const isUnstarted =
    pane.messages.length === 0 && !pane.isBusy && !initialPrompt;

  // The composer keeps its place among the children, so the draft and the
  // focus survive the step from the start screen to the thread.
  return (
    <div
      className={cn(
        "flex flex-1 flex-col overflow-hidden",
        isUnstarted && "justify-center",
      )}
    >
      {isUnstarted ? (
        <ChatStartHeading />
      ) : (
        <ConversationThread pane={pane} voice={messageVoice} />
      )}
      <ComposerDock
        workspaceId={workspaceId}
        conversationId={conversationId}
        pane={pane}
        modelInfo={modelInfo}
        completionModels={completionModels}
        starterContext={starterContext}
        initialReferences={initialPrompt ? [] : initialReferences}
        voiceControls={voiceControls}
        dictationEnabled={isDictationSupported(dictationEnabled)}
        onNewChat={onNewChat}
      />
      {isUnstarted && (
        <ChatStarters
          starterContext={starterContext}
          onSelect={(prompt) => pane.send(prompt)}
        />
      )}
    </div>
  );
}
