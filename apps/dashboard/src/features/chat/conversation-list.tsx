import {
  Button,
  cn,
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  ScrollArea,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { MessageSquare, Plus, Trash2 } from "lucide-react";
import { useAppState } from "~/providers/app-state";
import type { ConversationDto } from "~/server/services";

export type ConversationListProps = {
  conversations: readonly ConversationDto[];
  activeId: string | undefined;
  onCreate: () => void;
  onDelete: (id: string) => void;
  isCreating: boolean;
};

type ConversationListItemProps = {
  conversation: ConversationDto;
  isActive: boolean;
  onDelete: () => void;
  onSelect?: () => void;
};

export const conversationTitle = (
  conversation: Pick<ConversationDto, "id" | "title"> | null | undefined,
) =>
  !conversation
    ? "New chat"
    : conversation.title?.trim() || `Untitled — ${conversation.id.slice(0, 8)}`;

type ConversationListContentProps = ConversationListProps & {
  onSelect?: () => void;
};

type ConversationListBodyProps = Omit<ConversationListProps, "onCreate"> & {
  onCreate: () => void;
  onSelect?: () => void;
};

/** Scrollable conversation items without the outer header — for shell Views panels. */
export const ConversationListBody = ({
  conversations,
  activeId,
  onCreate,
  onDelete,
  isCreating,
  onSelect,
}: ConversationListBodyProps) => (
  <ScrollArea className="h-full flex-1">
    {conversations.length === 0 ? (
      <Empty className="border-none py-8">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MessageSquare aria-hidden />
          </EmptyMedia>
          <EmptyTitle className="text-sm">No conversations yet</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              onCreate();
              onSelect?.();
            }}
            disabled={isCreating}
          >
            Start a new chat
          </Button>
        </EmptyContent>
      </Empty>
    ) : (
      <ul className="flex flex-col gap-px p-2">
        {conversations.map((c) => (
          <ConversationListItem
            key={c.id}
            conversation={c}
            isActive={c.id === activeId}
            onDelete={() => onDelete(c.id)}
            onSelect={onSelect}
          />
        ))}
      </ul>
    )}
  </ScrollArea>
);

/** Header + scrollable list, shared by the desktop sidebar and the mobile sheet. */
const ConversationListContent = ({
  conversations,
  activeId,
  onCreate,
  onDelete,
  isCreating,
  onSelect,
}: ConversationListContentProps) => (
  <>
    <div className="flex items-center justify-between gap-2 border-b border-border/60 p-3">
      <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
        Conversations
      </h2>
      <Button
        size="icon-xs"
        variant="outline"
        onClick={() => {
          onCreate();
          onSelect?.();
        }}
        disabled={isCreating}
        aria-label="New conversation"
      >
        <Plus />
      </Button>
    </div>

    <ConversationListBody
      conversations={conversations}
      activeId={activeId}
      onCreate={onCreate}
      onDelete={onDelete}
      isCreating={isCreating}
      onSelect={onSelect}
    />
  </>
);

/** Desktop sidebar — permanently visible from md and up, hidden on mobile. */
export const ConversationList = (props: ConversationListProps) => (
  <div
    data-testid="conversation-list"
    className="hidden h-full w-72 shrink-0 flex-col border-r border-border/60 bg-muted/20 md:flex"
  >
    <ConversationListContent {...props} />
  </div>
);

export type ConversationHistorySheetProps = ConversationListProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** Mobile slide-in drawer — the same list, reachable via a header trigger. */
export const ConversationHistorySheet = ({
  open,
  onOpenChange,
  ...listProps
}: ConversationHistorySheetProps) => (
  <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent side="left" className="w-full max-w-xs gap-0 p-0 sm:max-w-sm">
      <SheetHeader className="sr-only">
        <SheetTitle>Conversations</SheetTitle>
        <SheetDescription>
          Browse and switch between conversations.
        </SheetDescription>
      </SheetHeader>
      <ConversationListContent
        {...listProps}
        onSelect={() => onOpenChange(false)}
      />
    </SheetContent>
  </Sheet>
);

function ConversationListItem({
  conversation,
  isActive,
  onDelete,
  onSelect,
}: ConversationListItemProps) {
  const { workspaceId } = useAppState();
  const title = conversationTitle(conversation);
  const updated = conversation.updatedAt
    ? formatDistanceToNow(conversation.updatedAt, { addSuffix: true })
    : null;

  return (
    <li className="group/item">
      <Link
        to="/w/$workspaceId/chat"
        params={{ workspaceId }}
        search={(prev) => ({ ...prev, conversation: conversation.id })}
        onClick={onSelect}
        className={cn(
          "flex items-start gap-2 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted/60",
          isActive && "bg-muted text-foreground",
        )}
      >
        <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">{title}</span>
          {updated && (
            <span className="text-[10px] font-mono text-muted-foreground/70">
              {updated}
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onDelete();
          }}
          className={cn(
            "mt-0.5 rounded p-1 text-muted-foreground transition-opacity",
            "hover:bg-destructive/10 hover:text-destructive",
            "focus-visible:bg-destructive/10 focus-visible:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            // Hover/fine pointer: reveal on row hover or focus-within.
            // Coarse pointer (touch): always available.
            "opacity-100 [@media(hover:hover)]:opacity-0",
            "[@media(hover:hover)]:group-hover/item:opacity-100",
            "[@media(hover:hover)]:group-focus-within/item:opacity-100",
          )}
          aria-label={`Delete ${title}`}
        >
          <Trash2 className="size-3" />
        </button>
      </Link>
    </li>
  );
}
