import { match } from "@onrails/pattern";
import type { ArtifactReference, MessageUsage } from "@renkonos/core";
import {
  Bubble,
  BubbleContent,
  cn,
  DocumentIcon,
  Markdown,
  Message,
  MessageContent,
  MessageFooter,
  MessageScrollerItem,
  Spinner,
  SystemMessage,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@renkonos/ui";
import type { UIMessage } from "@tanstack/ai";
import { Link } from "@tanstack/react-router";
import { Copy, RotateCcw, Volume2, VolumeX } from "lucide-react";
import type { ReactNode } from "react";
import { useViewer } from "~/hooks/use-viewer";
import {
  readArtifactReferences,
  readMessageError,
} from "~/lib/message-metadata";
import { useAppState } from "~/providers/app-state";
import { ActivityBlock } from "./activity-block";
import { AnswerSources } from "./answer-sources";
import { ApprovalCard } from "./approval-card";
import { CHAT_MARKDOWN_COMPONENTS } from "./citation-chip";
import { linkCitations } from "./citation-links";
import { type MessageBlock, messageBlocks } from "./message-blocks";
import { messageModel } from "./message-model";
import { formatTokens, messageUsage } from "./message-usage";
import { extractAssistantText } from "./voice/assistant-text";

/**
 * Per-message speaker control wiring, threaded from the chat pane's speech
 * controller. Absent when the TTS sidecar is not configured.
 */
export type MessageListVoice = {
  available: boolean;
  speakingMessageId: string | null;
  onSpeak: (message: UIMessage) => void;
};

type MessageSpeaker = {
  isSpeaking: boolean;
  onToggle: () => void;
};

export type ApprovalHandler = (
  approvalId: string,
  approved: boolean,
) => Promise<void> | void;

export type CopyHandler = (text: string) => Promise<void> | void;

export type RegenerateHandler = (messageId: string) => Promise<void> | void;

export type ChatStatus = "ready" | "submitted" | "streaming" | "error";

export type MessageListProps = {
  messages: UIMessage[];
  onApproval: ApprovalHandler;
  onCopy: CopyHandler;
  onRegenerate: RegenerateHandler;
  status: ChatStatus;
  voice?: MessageListVoice;
};

type ChatMessageItemProps = {
  message: UIMessage;
  onApproval: ApprovalHandler;
  onCopy: CopyHandler;
  onRegenerate: RegenerateHandler;
  isLast: boolean;
  isStreaming: boolean;
  voice?: MessageListVoice;
};

type AssistantActionsProps = {
  messageId: string;
  text: string;
  onCopy: CopyHandler;
  onRegenerate: RegenerateHandler;
  speaker?: MessageSpeaker;
};

/**
 * Renders a chat thread. `messageBlocks` folds a message's parts into prose,
 * work and pending changes; the attached artifacts and a failed turn's error
 * come from its metadata.
 */
export function MessageList({
  messages,
  onApproval,
  onCopy,
  onRegenerate,
  status,
  voice,
}: MessageListProps) {
  const isBusy = status === "submitted" || status === "streaming";
  const lastMessage = messages.at(-1);
  // Once the answer has a part, its own last block shows that work goes on.
  const showThinking =
    isBusy &&
    (lastMessage?.role !== "assistant" || lastMessage.parts.length === 0);

  return (
    <>
      {messages.map((m, i) => (
        // `MessageScrollerItem` is what makes a long transcript cheap: each
        // item is `content-visibility: auto`, so off-screen turns skip layout
        // and paint. `scrollAnchor` on the last one is what auto-scroll
        // follows while a turn streams.
        <MessageScrollerItem
          key={m.id}
          messageId={m.id}
          scrollAnchor={i === messages.length - 1}
        >
          <ChatMessageItem
            message={m}
            onApproval={onApproval}
            onCopy={onCopy}
            onRegenerate={onRegenerate}
            isLast={i === messages.length - 1}
            isStreaming={isBusy}
            voice={voice}
          />
        </MessageScrollerItem>
      ))}
      {showThinking && (
        <MessageScrollerItem scrollAnchor>
          <ThinkingIndicator />
        </MessageScrollerItem>
      )}
    </>
  );
}

/** Until the first part arrives: the same line that the work then shows. */
const ThinkingIndicator = () => (
  <p
    aria-live="polite"
    className="flex min-h-7 items-center gap-2 text-[13px] text-muted-foreground"
  >
    <Spinner aria-hidden className="size-3.5" />
    <span className="shimmer">Thinking</span>
  </p>
);

function ChatMessageItem(props: ChatMessageItemProps) {
  return props.message.role === "user" ? (
    <UserMessage message={props.message} />
  ) : (
    <AssistantMessage {...props} />
  );
}

/** The user's words stay literal text, in the only box that prose gets. */
const UserMessage = ({ message }: OfMessageProps) => (
  <Message align="end">
    <MessageContent className="items-end">
      <span className="sr-only">You</span>
      <ArtifactReferences message={message} />
      {messageBlocks(message).map((block, i) =>
        block.type === "text" ? (
          <Bubble
            // biome-ignore lint/suspicious/noArrayIndexKey: blocks only append
            key={i}
            variant="tinted"
            align="end"
            className="max-w-[80%]"
          >
            <BubbleContent className="whitespace-pre-wrap">
              {block.part.content}
            </BubbleContent>
          </Bubble>
        ) : null,
      )}
    </MessageContent>
  </Message>
);

function AssistantMessage({
  message,
  onApproval,
  onCopy,
  onRegenerate,
  isLast,
  isStreaming,
  voice,
}: ChatMessageItemProps) {
  const isLive = isLast && isStreaming;
  const text = extractAssistantText(message);
  const blocks = messageBlocks(message);

  return (
    <Message className="group">
      <MessageContent className="gap-4">
        <span className="sr-only">RenkonOS</span>
        {blocks.map((block, i) => (
          <AssistantBlock
            // biome-ignore lint/suspicious/noArrayIndexKey: blocks only append
            key={i}
            message={message}
            block={block}
            onApproval={onApproval}
            isLive={isLive && i === blocks.length - 1}
          />
        ))}
        <TurnError
          message={message}
          onRetry={
            isLast && !isStreaming
              ? () => void onRegenerate(message.id)
              : undefined
          }
        />
        {text && !isLive && (
          <>
            <AnswerSources text={text} />
            <AssistantFooter
              message={message}
              text={text}
              isLast={isLast}
              onCopy={onCopy}
              onRegenerate={onRegenerate}
              speaker={
                voice?.available
                  ? {
                      isSpeaking: voice.speakingMessageId === message.id,
                      onToggle: () => voice.onSpeak(message),
                    }
                  : undefined
              }
            />
          </>
        )}
      </MessageContent>
    </Message>
  );
}

type AssistantBlockProps = {
  message: UIMessage;
  block: MessageBlock;
  onApproval: ApprovalHandler;
  isLive: boolean;
};

const AssistantBlock = ({
  message,
  block,
  onApproval,
  isLive,
}: AssistantBlockProps) =>
  match(block)
    .returnType<ReactNode>()
    .with({ type: "text" }, ({ part }) => (
      <Markdown className="typeset-chat" components={CHAT_MARKDOWN_COMPONENTS}>
        {linkCitations(part.content)}
      </Markdown>
    ))
    .with({ type: "activity" }, ({ steps }) => (
      <ActivityBlock message={message} steps={steps} isLive={isLive} />
    ))
    .with({ type: "approval" }, ({ call }) =>
      call.approval ? (
        <ApprovalCard
          call={call}
          approvalId={call.approval.id}
          onResolve={onApproval}
        />
      ) : null,
    )
    .exhaustive();

type TurnMetaProps = { message: UIMessage; usage: MessageUsage | null };

/**
 * The model that wrote the turn and what it cost. It is per message because a
 * conversation can span several models (the switcher applies next turn).
 */
function TurnMeta({ message, usage }: TurnMetaProps) {
  const { locale } = useViewer();
  const model = messageModel(message);
  return (
    <>
      {model && (
        <span
          className="min-w-0 truncate"
          title={`Answered by ${model.modelId} (${model.provider})`}
        >
          {model.modelId}
        </span>
      )}
      {usage?.totalTokens != null && (
        <span
          className="shrink-0 tabular-nums"
          title={`~${usage.totalTokens.toLocaleString(locale)} tokens for this turn (input + output)`}
        >
          {formatTokens(usage.totalTokens)} tokens
        </span>
      )}
    </>
  );
}

type ActionItem = {
  key: string;
  tooltip: string;
  label: string;
  onClick: () => void;
  pressed?: boolean;
  icon: ReactNode;
};

const buildAssistantActionItems = ({
  messageId,
  text,
  onCopy,
  onRegenerate,
  speaker,
}: AssistantActionsProps): ActionItem[] => {
  const items: ActionItem[] = [
    {
      key: "copy",
      tooltip: "Copy",
      label: "Copy message",
      onClick: () => void onCopy(text),
      icon: <Copy className="size-3.5" />,
    },
    {
      key: "regenerate",
      tooltip: "Regenerate",
      label: "Regenerate response",
      onClick: () => void onRegenerate(messageId),
      icon: <RotateCcw className="size-3.5" />,
    },
  ];
  if (!speaker) return items;
  items.push({
    key: "speak",
    tooltip: speaker.isSpeaking ? "Stop speaking" : "Speak",
    label: speaker.isSpeaking ? "Stop speaking" : "Speak message",
    onClick: speaker.onToggle,
    pressed: speaker.isSpeaking,
    icon: speaker.isSpeaking ? (
      <VolumeX className="size-3.5" />
    ) : (
      <Volume2 className="size-3.5" />
    ),
  });
  return items;
};

type AssistantFooterProps = Omit<AssistantActionsProps, "messageId"> & {
  message: UIMessage;
  isLast: boolean;
};

/** In view under the newest answer; under the others it waits for a hover. */
function AssistantFooter({ message, isLast, ...props }: AssistantFooterProps) {
  const items = buildAssistantActionItems({ ...props, messageId: message.id });
  return (
    <MessageFooter
      className={cn(
        "-ml-1.5 gap-3 px-0 font-normal transition-opacity duration-150 motion-reduce:transition-none",
        !isLast &&
          "group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0",
      )}
    >
      <div className="flex shrink-0 items-center gap-0.5">
        {items.map(({ key, icon, ...item }) => (
          <MessageActionButton key={key} {...item}>
            {icon}
          </MessageActionButton>
        ))}
      </div>
      <TurnMeta message={message} usage={messageUsage(message)} />
    </MessageFooter>
  );
}

type MessageActionButtonProps = {
  tooltip: string;
  label: string;
  onClick: () => void;
  pressed?: boolean;
  children: ReactNode;
};

function MessageActionButton({
  tooltip,
  label,
  onClick,
  pressed,
  children,
}: MessageActionButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={onClick}
            aria-label={label}
            aria-pressed={pressed}
            className={cn(
              "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-9",
              pressed && "text-foreground",
            )}
          >
            {children}
          </button>
        }
      />
      <TooltipContent side="top">{tooltip}</TooltipContent>
    </Tooltip>
  );
}

type OfMessageProps = { message: UIMessage };

type TurnErrorProps = OfMessageProps & { onRetry: (() => void) | undefined };

/** Why a persisted turn failed, under whatever it managed to say. */
function TurnError({ message, onRetry }: TurnErrorProps) {
  const error = readMessageError(message);
  return error ? (
    <SystemMessage
      variant="error"
      fill
      cta={onRetry && { label: "Try again", onClick: onRetry }}
    >
      {error}
    </SystemMessage>
  ) : null;
}

const ArtifactReferences = ({ message }: OfMessageProps) =>
  readArtifactReferences(message).map((reference) => (
    <ArtifactReferenceChip key={reference.artifactId} reference={reference} />
  ));

type ArtifactReferenceChipProps = { reference: ArtifactReference };

function ArtifactReferenceChip({ reference }: ArtifactReferenceChipProps) {
  const { workspaceId } = useAppState();
  return (
    <Link
      to="/w/$workspaceId/artifacts/$artifactId"
      params={{ workspaceId, artifactId: reference.artifactId }}
      search={{ q: "", repo: "", view: "list", page: 1, limit: 25 }}
      className="inline-flex max-w-[80%] items-center gap-1.5 rounded-md border border-border/60 px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
      title={`Referenced artifact: ${reference.title}`}
    >
      <DocumentIcon className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{reference.title}</span>
    </Link>
  );
}
