import { ok, type ResultAsync } from "@onrails/result";
import {
  type AgentMode,
  type ArtifactReference,
  type Conversation,
  ConversationSchema,
  logger,
  type Message,
  type MessageModel,
  type MessageRole,
  MessageSchema,
  type MessageStatus,
  type MessageUsage,
  type ToolCall,
  tryAsync,
} from "@renkonos/core";
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  notInArray,
  sql,
} from "drizzle-orm";
import { parseFirstRowOr, Repository } from "../repo-kit";
import { conversations, messages } from "../schema";

/**
 * Statuses `markFailed` may overwrite. Excludes both terminal states, and
 * `failed` deliberately: the *first* failure recorded is the root cause, and
 * everything after it is cascade noise. Without this a generic "stopped
 * mid-tool-call" message could land second and bury the real reason (e.g. a
 * prompt schema validation error).
 */
const MARK_FAILABLE_STATUSES: readonly MessageStatus[] = [
  "pending",
  "streaming",
  "awaiting_approval",
  "rejected",
];

/**
 * States a turn can still be pausing from. Excludes the terminal pair: once a
 * row is `completed` or `failed` its turn is over.
 *
 * Exported because `turn.ts` narrows this same set to decide which row an
 * approval resume may adopt; deriving it there keeps the two from drifting.
 */
export const RESUMABLE_STATUSES: readonly MessageStatus[] = [
  "pending",
  "streaming",
  "awaiting_approval",
  "rejected",
];

const rowToConversation = (
  row: typeof conversations.$inferSelect,
): Conversation => ConversationSchema.parse(row);

const rowToMessage = (row: typeof messages.$inferSelect): Message =>
  MessageSchema.parse(row);

export type ConversationWithMessages = Conversation & {
  messages: Message[];
};

/** A row of the conversation list. */
export type ConversationSummary = Conversation & {
  /** The newest message is a tool call that waits for the user's approval. */
  awaitingApproval: boolean;
};

/**
 * The outer table is spelled out: in a query on one table Drizzle writes
 * columns without their table, and a bare `id` would mean `messages.id` here.
 */
const lastMessageStatus = sql<MessageStatus | null>`(
  select m.status from ${messages} m
  where m.conversation_id = "conversations"."id"
  order by m.position desc
  limit 1
)`;

export type AppendMessageInput = {
  id?: string;
  conversationId: string;
  workspaceId: string;
  role: MessageRole;
  content?: string;
  toolCalls?: ToolCall[] | null;
  toolCallId?: string | null;
  references?: ArtifactReference[] | null;
  status?: MessageStatus;
  error?: string | null;
  model?: MessageModel | null;
  /** Set on the assistant placeholder so its row correlates to `query_traces`. */
  traceId?: string | null;
};

export type UpdateAssistantMessageInput = {
  messageId: string;
  conversationId: string;
  workspaceId: string;
  content: string;
  toolCalls?: ToolCall[] | null;
  status: MessageStatus;
  error?: string | null;
  usage?: MessageUsage | null;
  model?: MessageModel | null;
};

export type MessageRef = {
  messageId: string;
  conversationId: string;
  workspaceId: string;
};

export type MarkAwaitingApprovalInput = MessageRef & {
  toolCalls: ToolCall[];
};

export type ResolveApprovalInput = MessageRef & {
  approved: boolean;
};

export type ResolveCurrentApprovalInput = {
  conversationId: string;
  workspaceId: string;
  approved: boolean;
  /**
   * SDK-generated approval id. Stored on the message row for telemetry only —
   * lookup matches the single `awaiting_approval` row in the conversation
   * (a turn pauses once, so there is at most one).
   */
  approvalId?: string;
};

export type MarkStreamingInput = MessageRef & {
  /** Replaces the row's calls, for answers that the pause did not have yet. */
  toolCalls?: ToolCall[];
};

export type MarkFailedInput = MessageRef & {
  error: string;
};

export type SetTitleInput = {
  conversationId: string;
  workspaceId: string;
  title: string;
};

/**
 * Default age before a `streaming` row is presumed orphaned.
 *
 * One hour, not seconds: the reaper keys off `created_at`, which is turn
 * *start*, so any threshold below the longest legitimate turn (iteration cap ×
 * slowest tool — the queued-ingestion tools alone wait up to 5 min) would fail
 * healthy in-flight turns. Callers normally pass `settings.agent.staleStreamingMs`.
 */
const DEFAULT_STALE_STREAMING_MS = 60 * 60_000;

export type ReaperOptions = {
  /** Streaming rows older than this many ms become `failed`. */
  olderThanMs?: number;
  /** Conversations whose run is known to be alive. */
  exceptConversationIds?: readonly string[];
};
type CreateConversationInput = {
  id?: string;
  workspaceId: string;
  title?: string | null;
  agentMode?: AgentMode | null;
};
type ListForProfileOptions = {
  limit?: number;
};

/**
 * Persistent store for chat conversations + messages.
 *
 * Ordering: callers should always read messages by `position ASC`. The
 * `bigserial` is monotonic per-table so this works across concurrent
 * inserts in different conversations.
 *
 * HITL: `messages.status` is the durable source of truth for
 * human-in-the-loop pauses (the chat stream's interrupt is the runtime
 * mechanism; this row is what survives reconnect/restart).
 */
export class ConversationRepository extends Repository {
  /** Create a new (empty) conversation for a profile. */
  create(input: CreateConversationInput): ResultAsync<Conversation, Error> {
    return tryAsync(
      this.db
        .insert(conversations)
        .values({
          id: input.id ?? crypto.randomUUID(),
          workspaceId: input.workspaceId,
          title: input.title ?? null,
          agentMode: input.agentMode ?? null,
        })
        .returning(),
    ).andThen(
      parseFirstRowOr(rowToConversation, "conversation insert returned no row"),
    );
  }

  /**
   * Hands out the workspace's unused conversation, if it has one, and moves it
   * to the top of the list. Unused: no title, no agent mode and no messages.
   */
  takeUnused(workspaceId: string): ResultAsync<Conversation | null, Error> {
    const unused = this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.workspaceId, workspaceId),
          isNull(conversations.title),
          isNull(conversations.agentMode),
          isNull(lastMessageStatus),
        ),
      )
      .orderBy(desc(conversations.updatedAt))
      .limit(1);
    return tryAsync(
      this.db
        .update(conversations)
        .set({ updatedAt: sql`now()` })
        .where(inArray(conversations.id, unused))
        .returning(),
    ).map(([row]) => (row ? rowToConversation(row) : null));
  }

  /** List conversations for a profile, newest-updated first. */
  listForWorkspace(
    workspaceId: string,
    opts: ListForProfileOptions = {},
  ): ResultAsync<ConversationSummary[], Error> {
    const limit = Math.max(1, Math.min(opts.limit ?? 50, 200));
    return tryAsync(
      this.db
        .select({
          conversation: getTableColumns(conversations),
          lastStatus: lastMessageStatus,
        })
        .from(conversations)
        .where(eq(conversations.workspaceId, workspaceId))
        .orderBy(desc(conversations.updatedAt))
        .limit(limit),
    ).map((rows) =>
      rows.map(({ conversation, lastStatus }) => ({
        ...rowToConversation(conversation),
        awaitingApproval: lastStatus === "awaiting_approval",
      })),
    );
  }

  /** Find a conversation by id, scoped to profile. */
  findById(
    conversationId: string,
    workspaceId: string,
  ): ResultAsync<Conversation | null, Error> {
    return tryAsync(
      this.db.query.conversations.findFirst({
        where: and(
          eq(conversations.id, conversationId),
          eq(conversations.workspaceId, workspaceId),
        ),
      }),
    ).map((row) => (row ? rowToConversation(row) : null));
  }

  /** Fetch a conversation plus all messages, ordered by position. */
  getWithMessages(
    conversationId: string,
    workspaceId: string,
  ): ResultAsync<ConversationWithMessages | null, Error> {
    return this.findById(conversationId, workspaceId).andThen((conv) =>
      !conv
        ? ok<ConversationWithMessages | null, Error>(null)
        : tryAsync(
            this.db
              .select()
              .from(messages)
              .where(
                and(
                  eq(messages.conversationId, conversationId),
                  eq(messages.workspaceId, workspaceId),
                ),
              )
              .orderBy(asc(messages.position)),
          ).map((rows) => ({
            ...conv,
            messages: rows.map(rowToMessage),
          })),
    );
  }

  /** Append a message. The DB assigns `position` via bigserial. */
  appendMessage(input: AppendMessageInput): ResultAsync<Message, Error> {
    const id = input.id ?? crypto.randomUUID();
    return tryAsync(
      this.db
        .insert(messages)
        .values({
          id,
          conversationId: input.conversationId,
          workspaceId: input.workspaceId,
          role: input.role,
          content: input.content ?? "",
          toolCalls: input.toolCalls ?? null,
          toolCallId: input.toolCallId ?? null,
          references: input.references ?? null,
          status: input.status ?? "pending",
          error: input.error ?? null,
          model: input.model ?? null,
          traceId: input.traceId ?? null,
        })
        .returning(),
    )
      .andThen(
        parseFirstRowOr(rowToMessage, "appendMessage: insert returned no rows"),
      )
      .andThen((message) =>
        this.#touchConversation(input.conversationId).map(() => message),
      );
  }

  /**
   * Single update writing the assistant message's final content + status.
   *
   * Guarded against `completed`: a delivered answer is the one state no later
   * writer may overwrite. Everything else (`streaming`, `pending`,
   * `awaiting_approval`, `rejected`, and `failed` — a row the reaper gave up on
   * whose stream then came back) stays finalizable, so the guard only ever
   * prevents loss. When the guard skips the write the existing row is returned
   * unchanged, keeping "row is already terminal" distinguishable from "row does
   * not exist" (still an `Err`, as callers and specs expect).
   */
  finalizeAssistant(
    input: UpdateAssistantMessageInput,
  ): ResultAsync<Message, Error> {
    return tryAsync(
      this.db
        .update(messages)
        .set({
          content: input.content,
          toolCalls: input.toolCalls ?? null,
          status: input.status,
          error: input.error ?? null,
          usage: input.usage ?? null,
          ...(input.model !== undefined ? { model: input.model } : {}),
        })
        .where(
          and(
            eq(messages.id, input.messageId),
            eq(messages.conversationId, input.conversationId),
            eq(messages.workspaceId, input.workspaceId),
            ne(messages.status, "completed"),
          ),
        )
        .returning(),
    )
      .andThen((rows) =>
        rows.length > 0
          ? ok<typeof rows, Error>(rows)
          : this.#findTerminalRow(input),
      )
      .andThen(
        parseFirstRowOr(
          rowToMessage,
          `finalizeAssistant: no row for message ${input.messageId}`,
        ),
      )
      .andThen((m) =>
        this.#touchConversation(input.conversationId).map(() => m),
      );
  }

  /**
   * Reads back a row a guarded update skipped, so the caller sees the state
   * that won rather than a spurious "no row" error. An empty result here means
   * the row really is absent.
   */
  #findTerminalRow(
    ref: MessageRef,
  ): ResultAsync<(typeof messages.$inferSelect)[], Error> {
    return tryAsync(
      this.db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, ref.messageId),
            eq(messages.conversationId, ref.conversationId),
            eq(messages.workspaceId, ref.workspaceId),
          ),
        )
        .limit(1),
    ).map((rows) => {
      if (rows.length > 0) {
        logger.info(
          { messageId: ref.messageId, status: rows[0]?.status },
          "conversation: skipped a status-guarded write on an already-terminal message",
        );
      }
      return rows;
    });
  }

  /**
   * Mark a message as awaiting approval and persist its proposed tool_calls.
   *
   * Guarded to non-terminal states: a pause must never be written over a
   * `completed`/`failed` row (a late transform event after the turn ended).
   * `pending`/`rejected` are allowed because a resumed turn can pause again on
   * a second mutating call.
   */
  markAwaitingApproval(
    input: MarkAwaitingApprovalInput,
  ): ResultAsync<void, Error> {
    return this.#guardedStatusWrite(
      input,
      { status: "awaiting_approval", toolCalls: input.toolCalls },
      RESUMABLE_STATUSES,
      "markAwaitingApproval",
    ).map(() => undefined);
  }

  /**
   * Resolve a paused `awaiting_approval` message by flipping its status to
   * `pending` (approved → loop continues and runs the tool) or `rejected`
   * (loop continues without running it). Caller is responsible for any
   * NOTIFY/wakeup needed by the in-memory pause.
   */
  resolveApproval(input: ResolveApprovalInput): ResultAsync<Message, Error> {
    return tryAsync(
      this.db
        .update(messages)
        .set({ status: input.approved ? "pending" : "rejected" })
        .where(
          and(
            eq(messages.id, input.messageId),
            eq(messages.conversationId, input.conversationId),
            eq(messages.workspaceId, input.workspaceId),
          ),
        )
        .returning(),
    ).andThen(
      parseFirstRowOr(
        rowToMessage,
        `resolveApproval: message ${input.messageId} not found in conversation ${input.conversationId}`,
      ),
    );
  }

  /**
   * Resolve the current `awaiting_approval` row in the conversation by
   * SDK approval id. Used by `/api/chat/approve` because the client only has
   * the SDK's runtime approval id, not our server-generated message id.
   *
   * Assumption: at most one `awaiting_approval` row per conversation at a
   * time. A turn can pause on several calls at once, but they share its row,
   * and the client reports its decision once it has every answer.
   */
  resolveCurrentAwaitingApproval(
    input: ResolveCurrentApprovalInput,
  ): ResultAsync<Message, Error> {
    return tryAsync(
      this.db
        .update(messages)
        .set({ status: input.approved ? "pending" : "rejected" })
        .where(
          and(
            eq(messages.conversationId, input.conversationId),
            eq(messages.workspaceId, input.workspaceId),
            eq(messages.status, "awaiting_approval"),
          ),
        )
        .returning(),
    ).andThen(
      parseFirstRowOr(
        rowToMessage,
        `resolveCurrentAwaitingApproval: no awaiting_approval row in conversation ${input.conversationId}` +
          (input.approvalId ? ` (approvalId=${input.approvalId})` : ""),
      ),
    );
  }

  /**
   * Mark a streaming message as failed with an error string.
   *
   * Guarded against both terminal states: `completed` so a late failure path
   * can't retract an answer the user already received, and `failed` so a
   * cascade failure can't bury the root cause recorded first. This is the
   * durable half of the in-memory `errorHandled`/`approvalRequested` flags in
   * `turn.ts`, which only cover one process's one stream.
   */
  markFailed(input: MarkFailedInput): ResultAsync<void, Error> {
    // A skip here is the point of the guard, so the flag is discarded.
    return this.#guardedStatusWrite(
      input,
      { status: "failed", error: input.error },
      MARK_FAILABLE_STATUSES,
      "markFailed",
    ).map(() => undefined);
  }

  /**
   * Reopen a settled-but-resumable row as `streaming`. Used when an approval
   * resume adopts the paused row: `/api/chat/approve` left it `pending` or
   * `rejected`, and the resumed stream is about to write to it again.
   *
   * Resolves `false` when the guard skipped the write — the row went terminal
   * between the resume lookup and here (a double-posted resume, or the reaper),
   * so it is no longer a row anything should stream into. Unlike the other
   * guarded writes this is a fault for the caller, not the desired outcome:
   * streaming on would finalize into a row that already carries a delivered
   * answer, and the new one would be dropped without a trace.
   */
  markStreaming({
    toolCalls,
    ...ref
  }: MarkStreamingInput): ResultAsync<boolean, Error> {
    return this.#guardedStatusWrite(
      ref,
      { status: "streaming", toolCalls },
      RESUMABLE_STATUSES,
      "markStreaming",
    );
  }

  /**
   * Applies a status write only when the row is in one of `allowed`, logging
   * (never erroring) when the guard skips it — a skip means a more terminal
   * writer already won, which for most callers is the desired outcome, not a
   * fault.
   *
   * Resolves to whether the write landed, because that is *not* true for every
   * caller: a skipped `markStreaming` means the row a resumed turn was about to
   * stream into is no longer live, and the caller has to know. Callers for whom
   * a skip is the desired outcome discard the flag.
   */
  #guardedStatusWrite(
    ref: MessageRef,
    values: Partial<typeof messages.$inferInsert>,
    allowed: readonly MessageStatus[],
    label: string,
  ): ResultAsync<boolean, Error> {
    return tryAsync(
      this.db
        .update(messages)
        .set(values)
        .where(
          and(
            eq(messages.id, ref.messageId),
            eq(messages.conversationId, ref.conversationId),
            eq(messages.workspaceId, ref.workspaceId),
            inArray(messages.status, [...allowed]),
          ),
        )
        .returning({ id: messages.id }),
    ).map((rows) => {
      if (rows.length === 0) {
        logger.info(
          { messageId: ref.messageId, write: label },
          "conversation: status guard skipped a write on an already-terminal message",
        );
        return false;
      }
      return true;
    });
  }

  /** Update a conversation's title (user-editable). */
  setTitle(input: SetTitleInput): ResultAsync<Conversation, Error> {
    return tryAsync(
      this.db
        .update(conversations)
        .set({ title: input.title, updatedAt: new Date() })
        .where(
          and(
            eq(conversations.id, input.conversationId),
            eq(conversations.workspaceId, input.workspaceId),
          ),
        )
        .returning(),
    ).andThen(
      parseFirstRowOr(
        rowToConversation,
        `setTitle: conversation ${input.conversationId} not found`,
      ),
    );
  }

  /**
   * Reap orphaned `streaming` rows whose owning process likely died.
   * Called at boot and (optionally) on conversation read so a refresh after a
   * crash sees `failed` rows instead of perpetual placeholders.
   */
  reapOrphanedStreaming(
    options: ReaperOptions = {},
  ): ResultAsync<number, Error> {
    const olderThanMs = options.olderThanMs ?? DEFAULT_STALE_STREAMING_MS;
    const cutoff = new Date(Date.now() - olderThanMs);
    return tryAsync(
      this.db
        .update(messages)
        .set({
          status: "failed",
          error: "The server restarted before the model finished responding.",
        })
        .where(
          and(
            eq(messages.status, "streaming"),
            lt(messages.createdAt, cutoff),
            notInArray(messages.conversationId, [
              ...(options.exceptConversationIds ?? []),
            ]),
          ),
        )
        .returning({ id: messages.id }),
    ).map((rows) => rows.length);
  }

  /**
   * Deletes everything after a message, for an answer that is made again.
   * Resolves to whether the message is stored in this conversation.
   */
  deleteMessagesAfter(ref: MessageRef): ResultAsync<boolean, Error> {
    const inConversation = and(
      eq(messages.conversationId, ref.conversationId),
      eq(messages.workspaceId, ref.workspaceId),
    );
    return tryAsync(
      this.db.transaction(async (tx) => {
        const [anchor] = await tx
          .select({ position: messages.position })
          .from(messages)
          .where(and(eq(messages.id, ref.messageId), inConversation));
        if (!anchor) return false;
        await tx
          .delete(messages)
          .where(and(inConversation, gt(messages.position, anchor.position)));
        return true;
      }),
    );
  }

  /** Hard delete a conversation; cascades to messages. */
  delete(
    conversationId: string,
    workspaceId: string,
  ): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .delete(conversations)
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.workspaceId, workspaceId),
          ),
        ),
    ).map(() => undefined);
  }

  #touchConversation(conversationId: string): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .update(conversations)
        .set({ updatedAt: sql`now()` })
        .where(eq(conversations.id, conversationId)),
    ).map(() => undefined);
  }
}
