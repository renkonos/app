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
import { MessageSquare, Plus, Trash2 } from "lucide-react";
import { useViewer } from "~/hooks/use-viewer";
import { useAppState } from "~/providers/app-state";
import type { ConversationSummaryDto } from "~/server/services";
import { groupByAge, shortAge } from "./conversation-groups";

export type ConversationListProps = {
  conversations: readonly ConversationSummaryDto[];
  activeId: string | undefined;
  onCreate: () => void;
  onDelete: (id: string) => void;
  isCreating: boolean;
};

type ConversationListItemProps = {
  conversation: ConversationSummaryDto;
  isActive: boolean;
  onDelete: () => void;
  onSelect?: () => void;
};

export const conversationTitle = (
  conversation: Pick<ConversationSummaryDto, "title"> | null | undefined,
) => conversation?.title?.trim() || "New chat";

type ConversationListContentProps = ConversationListProps & {
  onSelect?: () => void;
};

type ConversationListBodyProps = Omit<ConversationListProps, "onCreate"> & {
  onCreate: () => void;
  onSelect?: () => void;
};

/** Scrollable conversation items without the outer header — for shell Views panels. */
export function ConversationListBody({
  conversations,
  activeId,
  onCreate,
  onDelete,
  isCreating,
  onSelect,
}: ConversationListBodyProps) {
  const viewer = useViewer();
  return (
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
        <div className="flex flex-col gap-4 p-2">
          {groupByAge(conversations, viewer).map(({ label, items }) => (
            <section key={label} aria-label={label}>
              <h3
                suppressHydrationWarning
                className="px-2 pb-1 text-xs text-muted-foreground"
              >
                {label}
              </h3>
              <ul className="flex flex-col gap-px">
                {items.map((c) => (
                  <ConversationListItem
                    key={c.id}
                    conversation={c}
                    isActive={c.id === activeId}
                    onDelete={() => onDelete(c.id)}
                    onSelect={onSelect}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </ScrollArea>
  );
}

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
    <div className="flex h-16 items-center justify-between gap-2 pr-12 pl-4">
      <h2 className="text-sm font-medium">Conversations</h2>
      <Button
        size="icon"
        variant="ghost"
        className="size-11 text-muted-foreground"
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

/** One title and one piece of meta; delete takes the place of the age. */
function ConversationListItem({
  conversation,
  isActive,
  onDelete,
  onSelect,
}: ConversationListItemProps) {
  const { workspaceId } = useAppState();
  const viewer = useViewer();
  const title = conversationTitle(conversation);

  return (
    <li className="group/item relative">
      <Link
        to="/w/$workspaceId/chat"
        params={{ workspaceId }}
        search={(prev) => ({ ...prev, conversation: conversation.id })}
        onClick={onSelect}
        aria-current={isActive ? "page" : undefined}
        title={title}
        className={cn(
          "flex h-8 items-center gap-2 rounded-md px-2 text-[13px] transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:pr-12 pointer-coarse:text-sm",
          isActive && "bg-muted font-medium",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {conversation.awaitingApproval ? (
          <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-status-active">
            <span
              aria-hidden
              className="size-1.5 rounded-full bg-status-active"
            />
            Approval
          </span>
        ) : (
          <span
            suppressHydrationWarning
            className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground group-focus-within/item:opacity-0 [@media(hover:hover)]:group-hover/item:opacity-0"
          >
            {shortAge(conversation.updatedAt, viewer)}
          </span>
        )}
      </Link>
      <button
        type="button"
        onClick={onDelete}
        aria-label={`Delete ${title}`}
        className={cn(
          "absolute inset-y-0 right-0 flex w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-destructive focus-visible:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:w-11",
          "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within/item:opacity-100 [@media(hover:hover)]:group-hover/item:opacity-100",
          conversation.awaitingApproval && "hidden",
        )}
      >
        <Trash2 aria-hidden className="size-3.5" />
      </button>
    </li>
  );
}
