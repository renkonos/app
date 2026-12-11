import { match, when } from "@onrails/pattern";
import type { MessageModel, MessageUsage } from "@renkonos/core";
import {
  Avatar,
  AvatarFallback,
  Bubble,
  BubbleContent,
  cn,
  Markdown,
  Message,
  MessageAvatar,
  MessageContent,
  MessageFooter,
  MessageScrollerItem,
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
  RenkonSpinner,
  SystemMessage,
  TextShimmerLoader,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@renkonos/ui";
import type {
  DynamicToolUIPart,
  ToolUIPart,
  UIDataTypes,
  UIMessage,
  UIMessagePart,
  UITools,
} from "ai";
import { isToolUIPart } from "ai";

// Locally non-generic wrapper around `ai`'s `isToolUIPart`. The exported
// version is generic over `TOOLS` which defeats `when()` narrowing in
// `@onrails/pattern`; this concretizes it to the union we match on.
const isToolPart = (
  p: UIMessagePart<UIDataTypes, UITools>,
): p is ToolUIPart | DynamicToolUIPart => isToolUIPart(p);

import { Link } from "@tanstack/react-router";
import {
  Bot,
  Copy,
  FileText,
  RotateCcw,
  User,
  Volume2,
  VolumeX,
} from "lucide-react";
import { type CSSProperties, Fragment, type ReactNode } from "react";

import {
  type ArtifactReferencePart,
  isArtifactReferencePart,
} from "~/lib/artifact-reference-part";
import { isMessageErrorPart } from "~/lib/message-error-part";
import { useAppState } from "~/providers/app-state";
import { CHAT_MARKDOWN_COMPONENTS } from "./citation-chip";
import { linkCitations } from "./citation-links";
import { messageModel } from "./message-model";
import { formatTokens, messageUsage } from "./message-usage";
import { ToolStepCardForPart } from "./tool-step-card-for-part";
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

type Part = UIMessage["parts"][number];

type ChatMessageItemProps = {
  message: UIMessage;
  onApproval: ApprovalHandler;
  onCopy: CopyHandler;
  onRegenerate: RegenerateHandler;
  isLast: boolean;
  isStreaming: boolean;
  voice?: MessageListVoice;
};

type MessagePartViewProps = {
  part: Part;
  isUser: boolean;
  onApproval: ApprovalHandler;
  isStreamingTail: boolean;
};

type AssistantActionsProps = {
  messageId: string;
  text: string;
  onCopy: CopyHandler;
  onRegenerate: RegenerateHandler;
  speaker?: MessageSpeaker;
};

/**
 * Renders a chat message stream produced by `useChat`. Each `UIMessage` may
 * contain heterogeneous parts (`text`, `reasoning`, `tool-*`, `dynamic-tool`)
 * which we map 1:1 to dedicated UI primitives.
 *
 * Tool parts are the interesting case:
 *   - `state: "input-available"` / `"input-streaming"`: tool is running.
 *   - `state: "approval-requested"`: render an `ApprovalCard` inside the
 *     `ToolStepCard`. Resolving it calls `addToolApprovalResponse` upstream.
 *   - `state: "output-available"`: collapsed by default, expand to inspect.
 *   - `state: "output-error" | "output-denied"`: surfaced prominently.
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
  const showThinking =
    status === "submitted" ||
    (status === "streaming" &&
      (lastMessage?.role !== "assistant" ||
        (lastMessage?.parts.length ?? 0) === 0));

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

function ThinkingIndicator() {
  return (
    <Message className="items-start" aria-live="polite">
      {/* Phones: the header already names the speaker; the gutter costs ~40px. */}
      <MessageAvatar className="max-sm:hidden">
        <Avatar>
          <AvatarFallback>R</AvatarFallback>
        </Avatar>
      </MessageAvatar>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-widest text-muted-foreground">
          <Bot className="size-3" />
          RenkonOS
        </span>
        <span className="flex items-center gap-2">
          <RenkonSpinner className="size-4 text-status-active" aria-hidden />
          <TextShimmerLoader text="Thinking…" size="sm" className="font-mono" />
        </span>
      </div>
    </Message>
  );
}

/** Index of the last non-empty text part — actions sit under that bubble. */
const lastTextPartIndex = (message: UIMessage): number => {
  let last = -1;
  for (let i = 0; i < message.parts.length; i++) {
    const part = message.parts[i];
    if (part?.type === "text" && part.text.trim()) last = i;
  }
  return last;
};

function ChatMessageItem({
  message,
  onApproval,
  onCopy,
  onRegenerate,
  isLast,
  isStreaming,
  voice,
}: ChatMessageItemProps) {
  const isUser = message.role === "user";
  const assistantText = isUser ? "" : extractAssistantText(message);
  const showAssistantActions =
    !isUser && !isStreaming && assistantText.length > 0;
  const actionsAfterPart = showAssistantActions
    ? lastTextPartIndex(message)
    : -1;
  const usage = isUser ? null : messageUsage(message);
  const model = isUser ? null : messageModel(message);

  return (
    // `align` drives the row direction and the self-alignment of every
    // bubble beneath it, replacing the hand-rolled flex-row-reverse pair.
    <Message align={isUser ? "end" : "start"} className="group items-start">
      {/* Phones: the header already names the speaker; the gutter costs ~40px. */}
      <MessageAvatar className="max-sm:hidden">
        <Avatar>
          <AvatarFallback>{isUser ? "U" : "R"}</AvatarFallback>
        </Avatar>
      </MessageAvatar>
      <MessageContent
        className={cn("flex-1", isUser ? "items-end" : "items-start")}
      >
        <MessageHeader isUser={isUser} usage={usage} model={model} />

        {message.parts.map((part, idx) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts are positional and immutable per render
          <Fragment key={idx}>
            {idx === actionsAfterPart ? (
              <div className="relative mb-6 w-fit max-w-[min(48rem,100%)]">
                <MessagePartView
                  part={part}
                  isUser={isUser}
                  onApproval={onApproval}
                  isStreamingTail={isLast && isStreaming}
                />
                <AssistantActions
                  messageId={message.id}
                  text={assistantText}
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
              </div>
            ) : (
              <MessagePartView
                part={part}
                isUser={isUser}
                onApproval={onApproval}
                isStreamingTail={isLast && isStreaming}
              />
            )}
          </Fragment>
        ))}
      </MessageContent>
    </Message>
  );
}

type MessageHeaderProps = {
  isUser: boolean;
  usage: MessageUsage | null;
  model: MessageModel | null;
};

/**
 * Speaker label, plus the model that produced the turn and its token count
 * when the row recorded them. Per-message attribution matters because a
 * conversation can span several models (the switcher applies next turn).
 */
function MessageHeader({ isUser, usage, model }: MessageHeaderProps) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-mono uppercase tracking-widest text-muted-foreground">
      {isUser ? <User className="size-3" /> : <Bot className="size-3" />}
      {isUser ? "You" : "RenkonOS"}
      {model && (
        <span
          className="min-w-0 max-w-48 truncate normal-case tracking-normal text-muted-foreground/60"
          title={`Answered by ${model.modelId} (${model.provider})`}
        >
          · {model.modelId}
        </span>
      )}
      {usage?.totalTokens != null && (
        <span
          className="shrink-0 whitespace-nowrap text-muted-foreground/60"
          title={`~${usage.totalTokens.toLocaleString()} tokens for this turn (input + output)`}
        >
          · {formatTokens(usage.totalTokens)} tok
        </span>
      )}
    </span>
  );
}

const ACTION_STAGGER_MS = 35;
const ACTION_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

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

type StaggeredActionProps = {
  item: ActionItem;
  index: number;
};

/**
 * Icons stay fully opaque (parent owns fade). Only a short Y settle is
 * staggered — avoids double-opacity fighting the chip fade.
 */
const StaggeredAction = ({ item, index }: StaggeredActionProps) => (
  <span
    className={cn(
      "inline-flex translate-y-1.5",
      "transition-transform duration-200 motion-reduce:translate-y-0 motion-reduce:transition-none",
      "delay-0 group-hover:translate-y-0 group-hover:delay-(--stagger)",
      "group-focus-within:translate-y-0 group-focus-within:delay-(--stagger)",
    )}
    style={
      {
        "--stagger": `${index * ACTION_STAGGER_MS}ms`,
        transitionTimingFunction: ACTION_EASE,
      } as CSSProperties
    }
  >
    <MessageActionButton
      tooltip={item.tooltip}
      label={item.label}
      onClick={item.onClick}
      pressed={item.pressed}
    >
      {item.icon}
    </MessageActionButton>
  </span>
);

function AssistantActions(props: AssistantActionsProps) {
  const items = buildAssistantActionItems(props);

  return (
    <MessageFooter
      className={cn(
        // Chip sits on the bubble's bottom edge (user-tuned offset).
        // Keep this transform static — enter motion lives on the icons only.
        "absolute top-full left-2 z-10 -translate-y-1/4",
        "w-max max-w-none gap-0.5 rounded-md border border-border/45 bg-background/80 p-0.5 shadow-sm",
        "pointer-events-none opacity-0 transition-opacity duration-150",
        "group-hover:pointer-events-auto group-hover:opacity-100",
        "group-focus-within:pointer-events-auto group-focus-within:opacity-100",
        "motion-reduce:transition-none",
      )}
      style={{ transitionTimingFunction: ACTION_EASE } as CSSProperties}
    >
      {items.map((item, index) => (
        <StaggeredAction key={item.key} item={item} index={index} />
      ))}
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

/**
 * Replaces the `MessageAction` wrapper the previous `message` primitive
 * shipped: the current one has no action slots, so the tooltip is composed
 * here instead.
 */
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
              "rounded-sm p-1 text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground",
              pressed && "text-primary",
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

function MessagePartView({
  part,
  isUser,
  onApproval,
  isStreamingTail,
}: MessagePartViewProps) {
  return match(part)
    .returnType<ReactNode>()
    .with({ type: "text" }, (p) =>
      !p.text.trim() ? null : (
        // User turns stay literal text in a tinted bubble; assistant turns
        // render markdown on `typeset-chat`, the tighter of the two rhythms.
        <Bubble
          variant={isUser ? "tinted" : "secondary"}
          align={isUser ? "end" : "start"}
          className="max-w-[min(48rem,100%)]"
        >
          <BubbleContent>
            {isUser ? p.text : <AssistantMarkdown text={p.text} />}
          </BubbleContent>
        </Bubble>
      ),
    )
    .with({ type: "reasoning" }, (p) => (
      <Reasoning
        className="w-full max-w-[min(48rem,100%)]"
        isStreaming={isStreamingTail && p.state === "streaming"}
      >
        <ReasoningTrigger className="text-xs text-muted-foreground">
          Reasoning
        </ReasoningTrigger>
        <ReasoningContent
          markdown
          className="mt-2"
          contentClassName="rounded-md bg-muted/40 px-3 py-2"
        >
          {p.text}
        </ReasoningContent>
      </Reasoning>
    ))
    .with({ type: "step-start" }, () => null)
    .with({ type: "dynamic-tool" }, (p) => (
      <ToolStepCardForPart
        toolName={p.toolName}
        part={p}
        onApproval={onApproval}
        isLive={isStreamingTail}
      />
    ))
    .with(when(isToolPart), (p) => (
      <ToolStepCardForPart
        toolName={p.type.slice("tool-".length)}
        part={p}
        onApproval={onApproval}
        isLive={isStreamingTail}
      />
    ))
    .with(when(isArtifactReferencePart), (p) => (
      <ArtifactReferenceChip part={p} />
    ))
    .with(when(isMessageErrorPart), (p) => (
      <SystemMessage variant="error" fill className="max-w-[min(48rem,100%)]">
        {p.data.message}
      </SystemMessage>
    ))
    .otherwise(() => null);
}

type AssistantMarkdownProps = { text: string };

/** Assistant prose, with `[[cite:…]]` markers drawn as source chips. */
function AssistantMarkdown({ text }: AssistantMarkdownProps) {
  return (
    <Markdown className="typeset-chat" components={CHAT_MARKDOWN_COMPONENTS}>
      {linkCitations(text)}
    </Markdown>
  );
}

type ArtifactReferenceChipProps = { part: ArtifactReferencePart };

function ArtifactReferenceChip({ part }: ArtifactReferenceChipProps) {
  const { workspaceId } = useAppState();
  return (
    <Link
      to="/w/$workspaceId/artifacts/$artifactId"
      params={{ workspaceId, artifactId: part.data.artifactId }}
      search={{ q: "", repo: "", view: "list", page: 1, limit: 25 }}
      className="inline-flex max-w-[min(48rem,100%)] items-center gap-1.5 rounded-full border border-border/60 bg-card/60 px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
      title={`Referenced artifact: ${part.data.title}`}
    >
      <FileText className="size-3.5 shrink-0 text-primary/60" aria-hidden />
      <span className="truncate font-mono">{part.data.title}</span>
    </Link>
  );
}
