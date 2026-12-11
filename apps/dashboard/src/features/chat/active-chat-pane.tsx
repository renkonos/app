import type { ArtifactReference } from "@renkonos/core";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
  SystemMessage,
} from "@renkonos/ui";
import type { UIMessage } from "ai";
import { AudioLines, Gauge } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useShellView } from "~/layout/shell/workbench-views";
import type { AgentModelInfoDto, LlmModelDto } from "~/server/services";
import { ActiveModelBadge } from "./active-model-badge";
import { ChatContextPanel } from "./chat-context-panel";
import { chatErrorMessage } from "./chat-error-message";
import { Composer } from "./composer/composer-client";
import {
  ContextUsageDetails,
  ContextUsageGauge,
  contextUsageSummary,
} from "./context-usage-panel";
import type { StarterContext } from "./load-chat-data";
import { MessageList, type MessageListProps } from "./message-list";
import { conversationSources } from "./message-usage";
import { NewConversationCallout } from "./new-conversation-callout";
import { StudioPanelBody, StudioPopover } from "./studio/studio-popover";
import { useActiveChatPane } from "./use-active-chat-pane";
import { useChatVoice } from "./voice/use-chat-voice";
import { isDictationSupported } from "./voice/use-dictation";

type ActiveChatPaneProps = {
  conversationId: string;
  workspaceId: string;
  initialMessages: UIMessage[];
  /** Loader still has a streaming assistant row (hard-refresh fallback). */
  serverBusy?: boolean;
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

type ConversationThreadProps = Pick<
  MessageListProps,
  "messages" | "status" | "onApproval" | "onCopy" | "onRegenerate" | "voice"
> & {
  starterContext: StarterContext;
  onSuggestionSelect: (text: string) => void;
};

/** Scrollable message thread (or the empty-state callout) plus scroll button. */
const ConversationThread = ({
  messages,
  status,
  starterContext,
  onSuggestionSelect,
  onApproval,
  onCopy,
  onRegenerate,
  voice,
}: ConversationThreadProps) => (
  <MessageScrollerProvider defaultScrollPosition="end">
    <MessageScroller className="min-h-0 flex-1">
      <MessageScrollerViewport>
        <MessageScrollerContent className="mx-auto w-full max-w-4xl gap-6 px-4 py-6">
          {messages.length === 0 ? (
            <NewConversationCallout
              onSuggestionSelect={onSuggestionSelect}
              starterContext={starterContext}
            />
          ) : (
            <MessageList
              messages={messages}
              onApproval={onApproval}
              onCopy={onCopy}
              onRegenerate={onRegenerate}
              status={status}
              voice={voice}
            />
          )}
        </MessageScrollerContent>
      </MessageScrollerViewport>
      <MessageScrollerButton direction="end" />
    </MessageScroller>
  </MessageScrollerProvider>
);

type ComposerDockProps = {
  workspaceId: string;
  conversationId: string;
  messages: UIMessage[];
  modelInfo: AgentModelInfoDto;
  completionModels: LlmModelDto[];
  starterContext: StarterContext;
  initialReferences: ArtifactReference[];
  isBusy: boolean;
  error: { message?: string } | null | undefined;
  voiceControls: ReactNode;
  dictationEnabled: boolean;
  onNewChat: () => void;
  onSend: (text: string, references: ArtifactReference[]) => void;
  onStop: () => void;
  onRetry: () => void;
};

/** Floating multi-section composer under the thread. */
function ComposerDock({
  workspaceId,
  conversationId,
  messages,
  modelInfo,
  completionModels,
  starterContext,
  initialReferences,
  isBusy,
  error,
  voiceControls,
  dictationEnabled,
  onNewChat,
  onSend,
  onStop,
  onRetry,
}: ComposerDockProps) {
  const followUp = messages.length > 0;
  const [contextOpen, setContextOpen] = useState(false);
  const contextUsage = contextUsageSummary({
    messages,
    contextLength: modelInfo.contextLength,
    contextWindowSource: modelInfo.contextWindowSource,
  });

  return (
    <div className="bg-linear-to-t from-background via-background/95 to-transparent px-4 pt-2 pb-4">
      <div className="mx-auto w-full max-w-3xl space-y-2">
        <ChatErrorBanner error={error} isBusy={isBusy} onRetry={onRetry} />
        <Composer
          onSend={(draft) => onSend(draft.text, draft.references)}
          onStop={onStop}
          isBusy={isBusy}
          workspaceId={workspaceId}
          starterContext={starterContext}
          initialReferences={initialReferences}
          threadSources={conversationSources(messages)}
          onNewChat={onNewChat}
          headerSlot={
            contextUsage && contextOpen ? (
              <ContextUsageDetails
                summary={contextUsage}
                onClose={() => setContextOpen(false)}
              />
            ) : null
          }
          contextSlot={
            contextUsage ? (
              <ContextUsageGauge
                summary={contextUsage}
                open={contextOpen}
                onToggle={() => setContextOpen((open) => !open)}
              />
            ) : null
          }
          leadingSlot={
            <>
              <ActiveModelBadge
                modelInfo={modelInfo}
                completionModels={completionModels}
              />
              <StudioPopover
                workspaceId={workspaceId}
                conversationId={conversationId}
              />
            </>
          }
          trailingSlot={voiceControls}
          enableDictation={dictationEnabled}
          placeholder={
            followUp
              ? "Add a follow-up…"
              : "Ask RenkonOS anything…  @ to reference, / for prompts"
          }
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
      icon: <AudioLines className="size-3.5 shrink-0" aria-hidden />,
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

export function ActiveChatPane({
  conversationId,
  workspaceId,
  initialMessages,
  serverBusy = false,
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
    serverBusy,
  });
  const seededRef = useRef(initialMessages.length > 0);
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: fire once per conversation, not on every `send` identity change
  useEffect(() => {
    if (!initialPrompt || seededRef.current) return;
    seededRef.current = true;
    pane.send(initialPrompt);
  }, [initialPrompt]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <ConversationThread
        messages={pane.messages}
        status={pane.status}
        starterContext={starterContext}
        onSuggestionSelect={(text) => pane.send(text)}
        onApproval={pane.handleApproval}
        onCopy={pane.handleCopy}
        onRegenerate={pane.handleRegenerate}
        voice={messageVoice}
      />
      <ComposerDock
        workspaceId={workspaceId}
        conversationId={conversationId}
        messages={pane.messages}
        modelInfo={modelInfo}
        completionModels={completionModels}
        starterContext={starterContext}
        initialReferences={initialReferences}
        isBusy={pane.isBusy}
        error={pane.error}
        voiceControls={voiceControls}
        dictationEnabled={isDictationSupported(dictationEnabled)}
        onNewChat={onNewChat}
        onSend={pane.send}
        onStop={() => void pane.stop()}
        onRetry={pane.retry}
      />
    </div>
  );
}
