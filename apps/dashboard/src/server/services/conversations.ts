import { AgentModeSchema, WorkspaceIdSchema } from "@renkonos/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { cancelLiveRun } from "~/server/agent/live-runs";
import { getDashboardServices } from "~/server/agent/services";
import { authMiddleware } from "~/server/middleware/session";
import type { ConversationDto, ConversationWithMessagesDto } from "./dto";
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
const SetConversationTitleInputSchema = ConversationKeyInputSchema.extend({
  title: z.string(),
});

type ListConversationsInput = z.infer<typeof ListConversationsInputSchema>;
type CreateConversationInput = z.infer<typeof CreateConversationInputSchema>;
type ConversationKeyInput = z.infer<typeof ConversationKeyInputSchema>;
type SetConversationTitleInput = z.infer<
  typeof SetConversationTitleInputSchema
>;
type DeleteConversationResult = { ok: true };

/** List conversations for a profile, newest-updated first. */
export const listConversations = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ListConversationsInput) =>
    ListConversationsInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<ConversationDto[]> => {
    const { conversationRepo } = await getDashboardServices();
    return unwrapOrThrow(
      conversationRepo.listForWorkspace(data.workspaceId, {
        limit: data.limit,
      }),
    );
  });

/** Create a new (empty) conversation for a profile. */
export const createConversation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: CreateConversationInput) =>
    CreateConversationInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<ConversationDto> => {
    const { conversationRepo } = await getDashboardServices();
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

/** Update a conversation's title (user-editable). */
export const setConversationTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: SetConversationTitleInput) =>
    SetConversationTitleInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<ConversationDto> => {
    const { conversationRepo } = await getDashboardServices();
    return unwrapOrThrow(
      conversationRepo.setTitle({
        conversationId: data.conversationId,
        workspaceId: data.workspaceId,
        title: data.title,
      }),
    );
  });
