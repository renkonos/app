import { err, match, ok, type Result, ResultAsync } from "@onrails/result";
import { logger, logSwallow } from "@renkonos/core";
import { z } from "zod";
import type { AgentTurnContext, TurnNotPersistedError } from "./turn-types";
import { isResume } from "./turn-types";

/**
 * Writes the rows the stream will later finalize into, and reports whether
 * that succeeded.
 *
 * The severity split here is deliberate. The user message and the title seed
 * are best-effort: losing them degrades the transcript but the turn still
 * produces an answer the client can render. The assistant row is not — every
 * downstream write (`finalizeAssistant`, `markFailed`, `markAwaitingApproval`)
 * targets `assistantMessageId`, and all three are status-guarded, so if the
 * row is missing they each match zero rows and log at info. The turn would
 * stream a complete answer to the live client and then vanish entirely on the
 * next reload. Refusing the turn is the honest outcome.
 */
export const persistAgentTurnStart = (
  ctx: AgentTurnContext,
): ResultAsync<void, TurnNotPersistedError> =>
  ResultAsync.defer(async () => {
    await persistUserTurn(ctx);
    return openAssistantRow(ctx);
  });

/**
 * The best-effort half: the user's own message and the title seed. Skipped
 * entirely on a resume — both already landed on the original turn, and
 * re-appending would duplicate the row. Retry and Regenerate post a user
 * message that is already stored: the answers after it go away instead, as
 * they already did on the user's screen.
 */
async function persistUserTurn(ctx: AgentTurnContext): Promise<void> {
  const { opts, conversationRepo, userText, row } = ctx;
  // Persist even when userText is empty: artifact-only messages (no typed
  // text, only attached references) must still produce a user row in the DB.
  if (isResume(row) || !(userText || ctx.references.length > 0)) return;
  const messageId = userMessageId(ctx);
  if (messageId && (await rewindTo(ctx, messageId))) return;
  await conversationRepo
    .appendMessage({
      ...(messageId ? { id: messageId } : {}),
      conversationId: opts.conversationId,
      workspaceId: opts.workspaceId,
      role: "user",
      content: userText,
      references: ctx.references.length ? ctx.references : null,
      status: "completed",
    })
    .then(
      logSwallow("agent.turn: failed to persist user message", {
        conversationId: opts.conversationId,
      }),
    );
  await maybeSeedTitle(ctx);
}

/** The client's id for the newest user message, when it can be a row id. */
const userMessageId = ({ opts }: AgentTurnContext): string | undefined => {
  const last = opts.uiMessages.filter(({ role }) => role === "user").at(-1);
  const id = z.uuid().safeParse(last && "id" in last ? last.id : undefined);
  return id.success ? id.data : undefined;
};

/** Resolves to whether the message was already stored. */
const rewindTo = (ctx: AgentTurnContext, messageId: string): Promise<boolean> =>
  ctx.conversationRepo
    .deleteMessagesAfter({
      messageId,
      conversationId: ctx.opts.conversationId,
      workspaceId: ctx.opts.workspaceId,
    })
    .match(
      (found) => found,
      (error) => {
        logger.warn(
          { err: error.message, conversationId: ctx.opts.conversationId },
          "agent.turn: could not look for a repeated user message",
        );
        return false;
      },
    );

/**
 * The half that can refuse the turn: makes sure a live assistant row exists
 * for the stream to finalize into.
 */
function openAssistantRow(
  ctx: AgentTurnContext,
): ResultAsync<void, TurnNotPersistedError> {
  const { opts, conversationRepo, row } = ctx;
  // A resumed row is still sitting in the status the approve route left it in
  // (`pending`/`rejected`). Put it back to `streaming` so it reflects reality
  // and so the status-guarded writes downstream see a live row rather than a
  // settled one.
  return row.kind === "resume-adopted"
    ? conversationRepo
        .markStreaming({
          messageId: row.id,
          conversationId: opts.conversationId,
          workspaceId: opts.workspaceId,
          toolCalls: row.toolCalls,
        })
        .mapErr((error) =>
          turnNotPersisted(ctx, "reopen the resumed assistant row", error),
        )
        .andThen(reopenedOrRefuse(ctx))
    : conversationRepo
        .appendMessage({
          id: row.id,
          conversationId: opts.conversationId,
          workspaceId: opts.workspaceId,
          role: "assistant",
          content: "",
          status: "streaming",
          model: ctx.messageModel,
          traceId: ctx.traceId,
        })
        .mapErr((error) =>
          turnNotPersisted(ctx, "persist the assistant placeholder", error),
        )
        .map(() => undefined);
}

/**
 * The guard skipped the write: the row went terminal between the resume lookup
 * and the reopen. Streaming on would finalize into a row that already carries a
 * delivered answer, and `finalizeAssistant` would return that existing row as
 * an Ok — dropping this turn's answer with nothing in the logs to show for it.
 */
const reopenedOrRefuse =
  (ctx: AgentTurnContext) =>
  (landed: boolean): Result<void, TurnNotPersistedError> =>
    landed
      ? ok(undefined)
      : err(
          turnNotPersisted(
            ctx,
            "reopen the resumed assistant row (it already settled)",
            new Error("status guard skipped markStreaming"),
          ),
        );

/**
 * Logs the refusal at `error` (not `logSwallow`'s `warn`) and shapes it for
 * the route. Keyed by `traceId` like the other turn-level failures.
 */
function turnNotPersisted(
  ctx: AgentTurnContext,
  action: string,
  cause: Error,
): TurnNotPersistedError {
  logger.error(
    {
      err: cause.message,
      conversationId: ctx.opts.conversationId,
      messageId: ctx.row.id,
      traceId: ctx.traceId,
    },
    `agent.turn: could not ${action}; refusing the turn`,
  );
  return {
    kind: "turn_not_persisted",
    message: `Could not ${action}, so the answer could not be durably recorded. The turn was not started.`,
  };
}

/**
 * On the first user turn, seed `conversations.title` with the shared
 * truncate-60 seed. Best-effort: the existing title is read first so a
 * user-edited title is never clobbered. Persistence errors are logged.
 */
async function maybeSeedTitle(ctx: AgentTurnContext): Promise<void> {
  const { opts, conversationRepo: repo, titleSeed } = ctx;
  if (!titleSeed) return;
  const existing = await repo.findById(opts.conversationId, opts.workspaceId);
  const shouldSeed = match(
    existing,
    (conv) => conv !== null && (conv.title ?? "").trim().length === 0,
    () => false,
  );
  if (!shouldSeed) return;
  await repo
    .setTitle({
      conversationId: opts.conversationId,
      workspaceId: opts.workspaceId,
      title: titleSeed,
    })
    .then(
      logSwallow("agent.turn: failed to seed conversation title", {
        conversationId: opts.conversationId,
      }),
    );
}
