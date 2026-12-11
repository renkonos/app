import { match } from "@onrails/pattern";
import {
  logger,
  logSwallow,
  type MessageUsage,
  type ToolCall,
  verifyCitations,
} from "@renkonos/core";
import type { FinishReason, LanguageModelUsage } from "ai";
import { maybeRegenerateTitle } from "./title";
import {
  mapStaticToolCalls,
  type PartialTurn,
  type StaticToolCallLike,
} from "./turn-accumulator";
import { persistApprovalPause } from "./turn-approval";
import { recordGenerationTrace } from "./turn-trace";
import type { AgentTurnContext } from "./turn-types";

type AgentTurnFinishEvent = {
  text?: string;
  finishReason: FinishReason;
  staticToolCalls: StaticToolCallLike[];
  /** Calls into `dynamicTool()`-bound tools — remote MCP tools (see mcp-tools.ts). */
  dynamicToolCalls?: StaticToolCallLike[];
  totalUsage?: LanguageModelUsage;
};

/**
 * Normalizes the SDK's `totalUsage` (fields may be `undefined` or NaN when
 * a provider omits usage) plus the resolved catalog `contextLength` into
 * the persisted `MessageUsage` shape. Returns `null` when there is nothing
 * worth storing at all.
 */
export function toMessageUsage(
  usage: LanguageModelUsage | undefined,
  contextLength: number | null,
): MessageUsage | null {
  if (!usage && contextLength === null) return null;
  const toCount = (value: number | undefined) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0
      ? Math.round(value)
      : null;
  return {
    inputTokens: toCount(usage?.inputTokens),
    outputTokens: toCount(usage?.outputTokens),
    totalTokens: toCount(usage?.totalTokens),
    contextLength,
  };
}

/**
 * How a turn ended.
 *
 * The SDK gives four independent callbacks that can each observe an ending —
 * the approval transform, `onFinish`, `onError`, `onAbort` — and more than one
 * fires on most non-happy paths (`onFinish` always follows `onError`, and an
 * approval pause looks identical to "stopped without answering" from
 * `onFinish`'s side: empty text, finish reason `tool-calls`). Naming the
 * outcomes lets {@link makeTurnSettler} apply one stated precedence rule,
 * instead of every callback re-deriving whether it is allowed to write.
 */
export type TurnOutcome =
  | { kind: "approval-paused"; toolCall: ToolCall }
  | { kind: "errored"; error: unknown }
  | { kind: "aborted" }
  | { kind: "finished"; event: AgentTurnFinishEvent };

/**
 * Arbitrates the turn's terminal write.
 *
 * The rule is deliberately *not* "first outcome wins", which would be tidier
 * and would change behaviour. It is: **`finished` yields to any other outcome;
 * every other outcome writes.** That is exactly what the three booleans this
 * replaces encoded — `onFinish` checked all of them, the other three callbacks
 * checked nothing — but as one stated rule instead of a guard order the reader
 * had to reconstruct.
 *
 * The asymmetry is real, not an oversight. `onFinish` fires after `onError`,
 * after `onAbort`, and after an approval pause, every time carrying the same
 * degenerate empty-text event whose only available message is "stopped
 * mid-tool-call" — strictly more generic than whatever already landed, so it
 * must never overwrite. The other three each describe a distinct thing that
 * genuinely happened, and a later one supersedes an earlier one (a user who
 * cancels a turn that already errored gets the cancellation recorded, as
 * before).
 *
 * Reading `settled` is safe without synchronisation because `settle` records
 * the claim before its first `await`, and the SDK drives all four callbacks
 * from the same single-threaded stream pump.
 */
export function makeTurnSettler(ctx: AgentTurnContext, partial: PartialTurn) {
  let settledBy: TurnOutcome["kind"] | null = null;
  return async (outcome: TurnOutcome): Promise<void> => {
    if (outcome.kind === "finished" && settledBy) {
      logger.debug(
        {
          conversationId: ctx.opts.conversationId,
          traceId: ctx.traceId,
          settledBy,
        },
        "agent.turn: turn already settled; dropping the finish event",
      );
      return;
    }
    settledBy = outcome.kind;
    await match(outcome)
      .returnType<Promise<void>>()
      .with({ kind: "approval-paused" }, ({ toolCall }) =>
        persistApprovalPause(ctx, toolCall),
      )
      .with({ kind: "errored" }, ({ error }) => agentTurnOnError(ctx, error))
      .with({ kind: "aborted" }, () => agentTurnOnAbort(ctx, partial))
      .with({ kind: "finished" }, ({ event }) =>
        agentTurnOnFinish(ctx, event, partial),
      )
      .exhaustive();
  };
}

async function agentTurnOnFinish(
  ctx: AgentTurnContext,
  event: AgentTurnFinishEvent,
  partial: PartialTurn,
): Promise<void> {
  const { opts, conversationRepo, model, userText } = ctx;
  // Prefer the accumulator: unlike the event's call list it carries each
  // call's outcome. The event stays as a fallback for a stream that finishes
  // without ever surfacing `tool-call` parts.
  const toolCalls =
    partial.toolCalls.length > 0
      ? partial.toolCalls
      : mapStaticToolCalls([
          ...event.staticToolCalls,
          ...(event.dynamicToolCalls ?? []),
        ]);
  const text = verifiedText(ctx, event.text ?? "", partial);
  await persistTurnOutcome(ctx, event, text, toolCalls);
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
  event: AgentTurnFinishEvent,
  text: string,
  toolCalls: ToolCall[] | null,
): Promise<void> {
  const { opts, conversationRepo } = ctx;
  const assistantMessageId = ctx.row.id;
  const status = finishReasonToStatus(event.finishReason);
  // A terminal step whose finish reason is still "tool-calls" means the
  // multi-step loop stopped without ever letting the model see a tool
  // result and synthesize an answer — either the iteration cap was hit on
  // a tool-call step (maxIterations too low to reach the forced-synthesis
  // step), or a tool execution never resolved in time for the SDK's
  // per-step continuation check. Either way any accompanying text is just
  // preamble ("Let me check that..."), not a real answer, so this must not
  // be persisted as "completed".
  const stalledOnToolCalls =
    event.finishReason === "tool-calls" &&
    toolCalls !== null &&
    toolCalls.length > 0;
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
      toolCalls,
      status,
      usage: toMessageUsage(event.totalUsage, ctx.contextLength),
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

/**
 * Terminal persistence for a cancelled turn. Keeps whatever text the user
 * already saw (accumulated by the stream transform) instead of discarding it,
 * and records the cancellation as the failure reason.
 */
async function agentTurnOnAbort(
  ctx: AgentTurnContext,
  partial: PartialTurn,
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
      error: TURN_CANCELED_ERROR,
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
  // `cause` carries the AI SDK's ZodError for prompt/schema validation
  // failures (e.g. "messages do not match the ModelMessage[] schema"),
  // which is otherwise silently dropped — it's what actually pinpoints the
  // invalid field instead of just the generic top-level message.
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

function finishReasonToStatus(reason: FinishReason): "failed" | "completed" {
  return reason === "error" || reason === "content-filter"
    ? "failed"
    : "completed";
}
