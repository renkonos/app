import { useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  type ConversationDto,
  createConversation as createConversationFn,
  deleteConversation as deleteConversationFn,
} from "~/server/services";
import { discardChatSession } from "./chat-session-cache";
import type { ChatSearchParams } from "./types";

const addId = (prev: ReadonlySet<string>, id: string): ReadonlySet<string> => {
  if (prev.has(id)) return prev;
  const next = new Set(prev);
  next.add(id);
  return next;
};

const removeId = (
  prev: ReadonlySet<string>,
  id: string,
): ReadonlySet<string> => {
  if (!prev.has(id)) return prev;
  const next = new Set(prev);
  next.delete(id);
  return next;
};

/** Drop pending ids the loader no longer returns (delete settled). */
const pruneAbsentIds = (
  prev: ReadonlySet<string>,
  conversations: readonly ConversationDto[],
): ReadonlySet<string> => {
  if (prev.size === 0) return prev;
  const present = new Set(conversations.map((c) => c.id));
  let changed = false;
  const next = new Set<string>();
  for (const id of prev) {
    if (present.has(id)) next.add(id);
    else changed = true;
  }
  return changed ? next : prev;
};

const filterPendingDeletes = (
  conversations: readonly ConversationDto[],
  pendingDeleteIds: ReadonlySet<string>,
): ConversationDto[] =>
  pendingDeleteIds.size === 0
    ? [...conversations]
    : conversations.filter((c) => !pendingDeleteIds.has(c.id));

/** Prefer the next row in the list after a delete; undefined → empty pane. */
const nextConversationId = (
  conversations: readonly ConversationDto[],
  deletedId: string,
): string | undefined => conversations.find((c) => c.id !== deletedId)?.id;

function usePendingDeleteIds(conversations: readonly ConversationDto[]) {
  const [pendingDeleteIds, setPendingDeleteIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  useEffect(() => {
    setPendingDeleteIds((prev) => pruneAbsentIds(prev, conversations));
  }, [conversations]);

  const markPending = useCallback((id: string) => {
    setPendingDeleteIds((prev) => addId(prev, id));
  }, []);

  const unmarkPending = useCallback((id: string) => {
    setPendingDeleteIds((prev) => removeId(prev, id));
  }, []);

  const visibleConversations = useMemo(
    () => filterPendingDeletes(conversations, pendingDeleteIds),
    [conversations, pendingDeleteIds],
  );

  return { visibleConversations, markPending, unmarkPending };
}

function useCreateConversation(workspaceId: string) {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);

  const onCreate = async (seedPrompt?: string) => {
    if (creating) return;
    setCreating(true);
    try {
      const conv = await createConversationFn({ data: { workspaceId } });
      await navigate({
        to: "/w/$workspaceId/chat",
        params: { workspaceId },
        search: (prev) => ({
          ...prev,
          conversation: conv.id,
          prompt: seedPrompt,
        }),
      });
    } catch (err) {
      toast.error("Failed to create conversation", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCreating(false);
    }
  };

  return { creating, onCreate };
}

export function useChatPageActions(
  workspaceId: string,
  search: ChatSearchParams,
  conversations: readonly ConversationDto[],
) {
  const navigate = useNavigate();
  const router = useRouter();
  const deleteInflightRef = useRef(new Set<string>());
  const activeId = search.conversation;
  const { creating, onCreate } = useCreateConversation(workspaceId);
  const { visibleConversations, markPending, unmarkPending } =
    usePendingDeleteIds(conversations);

  const onDelete = useCallback(
    async (id: string) => {
      if (deleteInflightRef.current.has(id)) return;
      deleteInflightRef.current.add(id);
      markPending(id);

      try {
        await deleteConversationFn({
          data: { workspaceId, conversationId: id },
        });
        discardChatSession(id);
        if (activeId === id) {
          await navigate({
            to: "/w/$workspaceId/chat",
            params: { workspaceId },
            search: (prev) => ({
              ...prev,
              conversation: nextConversationId(visibleConversations, id),
            }),
          });
        }
        await router.invalidate();
      } catch (err) {
        unmarkPending(id);
        toast.error("Failed to delete conversation", {
          description: err instanceof Error ? err.message : String(err),
        });
      } finally {
        deleteInflightRef.current.delete(id);
      }
    },
    [
      activeId,
      markPending,
      navigate,
      router,
      unmarkPending,
      visibleConversations,
      workspaceId,
    ],
  );

  return {
    activeId,
    creating,
    conversations: visibleConversations,
    onCreate,
    onDelete,
  };
}
