import { AgentModeSchema, WorkspaceIdSchema } from "@renkonos/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { cancelLiveRun } from "~/server/agent/live-runs";
import { getDashboardServices } from "~/server/agent/services";
import { authMiddleware } from "~/server/middleware/session";
import type {
  ConversationDto,
  ConversationSummaryDto,
  ConversationWithMessagesDto,
} from "./dto";
import { unwrapOrThrow } from "./unwrap";

const ListConversationsInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  limit: z.number().optional(),
});
const CreateConversationInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  title: z.string().nullable().optional(),
  agentMode: AgentModeSchema.nullable().optional(),
});
const ConversationKeyInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  conversationId: z.string(),
});

type ListConversationsInput = z.infer<typeof ListConversationsInputSchema>;
type CreateConversationInput = z.infer<typeof CreateConversationInputSchema>;
type ConversationKeyInput = z.infer<typeof ConversationKeyInputSchema>;
type DeleteConversationResult = { ok: true };

/** List conversations for a profile, newest-updated first. */
export const listConversations = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ListConversationsInput) =>
    ListConversationsInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<ConversationSummaryDto[]> => {
    const { conversationRepo } = await getDashboardServices();
    return unwrapOrThrow(
      conversationRepo.listForWorkspace(data.workspaceId, {
        limit: data.limit,
      }),
    );
  });

/**
 * An empty conversation. A plain one is reused while it is still unused, so
 * "New conversation" does not leave an empty chat behind on every click.
 */
export const createConversation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: CreateConversationInput) =>
    CreateConversationInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<ConversationDto> => {
    const { conversationRepo } = await getDashboardServices();
    const isPlain = !data.title && !data.agentMode;
    const unused = isPlain
      ? await unwrapOrThrow(conversationRepo.takeUnused(data.workspaceId))
      : null;
    if (unused) return unused;
    return unwrapOrThrow(
      conversationRepo.create({
        workspaceId: data.workspaceId,
        title: data.title ?? null,
        agentMode: data.agentMode ?? null,
      }),
    );
  });

/** Fetch a conversation plus all messages, ordered by position. Null if not found. */
export const getConversation = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ConversationKeyInput) =>
    ConversationKeyInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<ConversationWithMessagesDto | null> => {
    const { conversationRepo } = await getDashboardServices();
    return unwrapOrThrow(
      conversationRepo.getWithMessages(data.conversationId, data.workspaceId),
    );
  });

/** Delete a conversation; cascades to messages. */
export const deleteConversation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: ConversationKeyInput) =>
    ConversationKeyInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<DeleteConversationResult> => {
    const { conversationRepo } = await getDashboardServices();
    await unwrapOrThrow(
      conversationRepo.delete(data.conversationId, data.workspaceId),
    );
    cancelLiveRun(data.conversationId);
    return { ok: true as const };
  });
