import { match } from "@onrails/pattern";
import {
  logger,
  logSwallow,
  type MessageUsage,
  verifyCitations,
} from "@renkonos/core";
import type { TokenUsage } from "@tanstack/ai";
import { maybeRegenerateTitle } from "./title";
import type { PartialTurn } from "./turn-accumulator";
import { persistApprovalPause } from "./turn-approval";
import { recordGenerationTrace } from "./turn-trace";
import type { AgentTurnContext } from "./turn-types";

/**
 * Normalizes the turn's summed usage (a count may be missing or NaN when a
 * provider omits it) plus the resolved catalog `contextLength` into
 * the persisted `MessageUsage` shape. Returns `null` when there is nothing
 * worth storing at all.
 */
export function toMessageUsage(
  usage: TokenUsage | undefined,
  contextLength: number | null,
): MessageUsage | null {
  if (!usage && contextLength === null) return null;
  const toCount = (value: number | undefined) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0
      ? Math.round(value)
      : null;
  return {
    inputTokens: toCount(usage?.promptTokens),
    outputTokens: toCount(usage?.completionTokens),
    totalTokens: toCount(usage?.totalTokens),
    contextLength,
  };
}

/** How a turn ended. `streamAgentTurn` decides which one, exactly once. */
export type TurnOutcome =
  | { kind: "approval-paused" }
  | { kind: "errored"; error: unknown }
  | { kind: "aborted"; interrupted: boolean }
  | { kind: "finished" };

/** Writes the turn's ending to its assistant row. */
export const settleTurn = (
  ctx: AgentTurnContext,
  partial: PartialTurn,
  outcome: TurnOutcome,
): Promise<void> =>
  match(outcome)
    .returnType<Promise<void>>()
    .with({ kind: "approval-paused" }, () =>
      persistApprovalPause(ctx, partial.toolCalls),
    )
    .with({ kind: "errored" }, ({ error }) => agentTurnOnError(ctx, error))
    .with({ kind: "aborted" }, ({ interrupted }) =>
      agentTurnOnAbort(
        ctx,
        partial,
        interrupted ? TURN_INTERRUPTED_ERROR : TURN_CANCELED_ERROR,
      ),
    )
    .with({ kind: "finished" }, () => agentTurnOnFinish(ctx, partial))
    .exhaustive();

async function agentTurnOnFinish(
  ctx: AgentTurnContext,
  partial: PartialTurn,
): Promise<void> {
  const { opts, conversationRepo, model, userText } = ctx;
  const text = verifiedText(ctx, partial.answer, partial);
  await persistTurnOutcome(ctx, partial, text);
  recordGenerationTrace(ctx, text);
  if (userText) {
    await maybeRegenerateTitle({
      model,
      repo: conversationRepo,
      conversationId: opts.conversationId,
      workspaceId: opts.workspaceId,
      seed: ctx.titleSeed,
      userText,
      assistantText: text,
    });
  }
}

/**
 * Strips citation markers this turn's tool results do not support, so the
 * persisted answer never carries a chip pointing at a chunk the model never
 * saw. An invented citation reads as evidence, which makes it worse than the
 * plain sentence it decorates — see `verifyCitations`.
 */
function verifiedText(
  ctx: AgentTurnContext,
  text: string,
  partial: PartialTurn,
): string {
  const verdict = verifyCitations(text, partial.citationTargets);
  if (verdict.dropped.length > 0) {
    logger.warn(
      {
        conversationId: ctx.opts.conversationId,
        messageId: ctx.row.id,
        traceId: ctx.traceId,
        dropped: verdict.dropped.map((ref) => ref.raw),
        kept: verdict.kept.length,
      },
      "agent.turn: dropped unverifiable citations",
    );
  }
  return verdict.text;
}

/**
 * Writes the turn's terminal row: either a real answer, or a failure for the
 * two ways a "successful" finish can still carry no answer for the user.
 */
async function persistTurnOutcome(
  ctx: AgentTurnContext,
  partial: PartialTurn,
  text: string,
): Promise<void> {
  const { opts, conversationRepo } = ctx;
  const assistantMessageId = ctx.row.id;
  const { finishReason, toolCalls } = partial;
  const status = finishReason === "content_filter" ? "failed" : "completed";
  // A last step that still ends on tool calls means the loop stopped before
  // the model could read a result and answer: the iteration cap was hit on a
  // tool-call step. Any text is then just a preamble ("Let me check that..."),
  // so this must not be persisted as "completed".
  const stalledOnToolCalls =
    finishReason === "tool_calls" && toolCalls.length > 0;
  if (
    status === "completed" &&
    (text.trim().length === 0 || stalledOnToolCalls)
  ) {
    await markTurnFailed(
      ctx,
      stalledOnToolCalls
        ? "The model stopped mid-tool-call without producing a final response."
        : emptyResponseMessage(ctx),
    );
    return;
  }
  await conversationRepo
    .finalizeAssistant({
      messageId: assistantMessageId,
      conversationId: opts.conversationId,
      workspaceId: opts.workspaceId,
      content: text,
      toolCalls: toolCalls.length > 0 ? toolCalls : null,
      status,
      usage: toMessageUsage(partial.usage, ctx.contextLength),
      model: ctx.messageModel,
    })
    .then(
      logSwallow("agent.turn: finalizeAssistant failed", {
        conversationId: opts.conversationId,
        messageId: assistantMessageId,
      }),
    );
}

/**
 * The empty-text failure (#351) is usually the model's prompt getting
 * silently truncated upstream, not the model itself misbehaving — Ollama
 * drops tokens off the front of an oversized prompt rather than erroring.
 * `usage.inputTokens` can't detect this: prefix caching makes providers
 * report a near-zero count for a prompt that was actually huge (observed:
 * 41 reported for a 32,766-token request). Compaction's own pre-send
 * estimate doesn't have that blind spot, so this reports that instead.
 */
function emptyResponseMessage(ctx: AgentTurnContext): string {
  const base = "The model finished without producing a response.";
  const { promptTokenEstimate, contextLength } = ctx;
  return contextLength !== null
    ? `${base} (prompt ≈${promptTokenEstimate} tokens vs a ${contextLength}-token window — history was likely truncated upstream.)`
    : `${base} (prompt ≈${promptTokenEstimate} tokens; no context window is configured for this model, so compaction never ran — see agent.contextLength.)`;
}

/**
 * Marks the assistant message failed, swallowing any persistence error.
 * Logs the actual failure reason (previously silent — `logSwallow` below
 * only fires when the DB write itself fails, not the turn failure it's
 * recording), keyed by `traceId` so it's greppable against the same id
 * `query_traces` rows carry.
 */
function markTurnFailed(ctx: AgentTurnContext, error: string): Promise<void> {
  const { opts, conversationRepo } = ctx;
  const assistantMessageId = ctx.row.id;
  logger.warn(
    {
      conversationId: opts.conversationId,
      messageId: assistantMessageId,
      traceId: ctx.traceId,
      error,
    },
    "agent.turn: turn failed",
  );
  return conversationRepo
    .markFailed({
      messageId: assistantMessageId,
      conversationId: opts.conversationId,
      workspaceId: opts.workspaceId,
      error,
    })
    .then(
      logSwallow("agent.turn: markFailed failed", {
        conversationId: opts.conversationId,
        messageId: assistantMessageId,
      }),
    );
}

/**
 * Distinguishable marker for a user/transport cancellation. Kept as a constant
 * so the state is greppable in logs and assertable in tests without adding an
 * `aborted` value to `MessageStatusSchema` — `failed` already renders as
 * "partial text + error" in the client, which is exactly the desired UI.
 */
export const TURN_CANCELED_ERROR =
  "Canceled before the model finished responding.";

/** The server stopped during the turn, which the user did not ask for. */
export const TURN_INTERRUPTED_ERROR =
  "The server restarted before the model finished responding.";

/**
 * Terminal persistence for a cancelled turn. Keeps whatever text the user
 * already saw instead of discarding it,
 * and records the cancellation as the failure reason.
 */
async function agentTurnOnAbort(
  ctx: AgentTurnContext,
  partial: PartialTurn,
  error: string,
): Promise<void> {
  const { opts, conversationRepo } = ctx;
  const assistantMessageId = ctx.row.id;
  logger.info(
    {
      conversationId: opts.conversationId,
      messageId: assistantMessageId,
      traceId: ctx.traceId,
      partialChars: partial.text.length,
      toolCalls: partial.toolCalls.length,
    },
    "agent.turn: aborted",
  );
  await conversationRepo
    .finalizeAssistant({
      messageId: assistantMessageId,
      conversationId: opts.conversationId,
      workspaceId: opts.workspaceId,
      content: verifiedText(ctx, partial.text, partial),
      toolCalls: partial.toolCalls.length > 0 ? partial.toolCalls : null,
      status: "failed",
      error,
      model: ctx.messageModel,
    })
    .then(
      logSwallow("agent.turn: abort finalize failed", {
        conversationId: opts.conversationId,
        messageId: assistantMessageId,
      }),
    );
}

async function agentTurnOnError(
  ctx: AgentTurnContext,
  error: unknown,
): Promise<void> {
  const { opts, conversationRepo } = ctx;
  const assistantMessageId = ctx.row.id;
  const message = error instanceof Error ? error.message : String(error);
  const cause = error instanceof Error ? error.cause : undefined;
  logger.error(
    {
      err: message,
      cause,
      conversationId: opts.conversationId,
      traceId: ctx.traceId,
    },
    "agent.turn: stream error",
  );
  await conversationRepo
    .markFailed({
      messageId: assistantMessageId,
      conversationId: opts.conversationId,
      workspaceId: opts.workspaceId,
      error: message,
    })
    .then(logSwallow("agent.turn: markFailed swallowed"));
}
