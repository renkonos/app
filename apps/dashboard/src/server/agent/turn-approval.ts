import { V } from "@authaz/vorpal-ts/fn";
import { match as matchResult } from "@onrails/result";
import { logger, logSwallow, type ToolCall } from "@renkonos/core";
import {
  type ConversationRepository,
  RESUMABLE_STATUSES,
} from "@renkonos/storage";
import type { TextStreamPart, ToolSet, UIMessage } from "ai";
import {
  accumulatePart,
  isJsonObject,
  type PartialTurn,
  settleToolCall,
  toCallRef,
} from "./turn-accumulator";
import type { TurnOutcome } from "./turn-outcome";
import type {
  AgentTurnContext,
  RunAgentTurnOptions,
  TurnRow,
} from "./turn-types";

/**
 * Classifies this turn into one of the three {@link TurnRow} cases, doing the
 * resume lookup only when the request actually is one.
 */
export async function resolveTurnRow(
  repo: ConversationRepository,
  opts: RunAgentTurnOptions,
): Promise<TurnRow> {
  if (!isApprovalResumeRequest(opts.uiMessages)) {
    return { kind: "fresh", id: crypto.randomUUID() };
  }
  const adopted = await findResumedAssistantMessageId(repo, opts);
  return adopted === undefined
    ? { kind: "resume-orphaned", id: crypto.randomUUID() }
    : { kind: "resume-adopted", id: adopted };
}

type ApprovalAwarePart = {
  state?: unknown;
  approval?: { approved?: unknown } | null;
};

/**
 * Detects the approval-resume re-POST. On a fresh turn the last UI message
 * is the new user message; on a resume the client re-sends the same array,
 * now ending with the assistant message whose tool part carries the
 * `approval-responded` payload (`approval.approved` is set on already
 * settled parts such as `output-denied`).
 */
function isApprovalResumeRequest(uiMessages: UIMessage[]): boolean {
  const last = uiMessages.at(-1);
  return last?.role !== "assistant"
    ? false
    : last.parts.some((part) => {
        const p = part as ApprovalAwarePart;
        return (
          p.state === "approval-responded" ||
          (typeof p.approval === "object" &&
            p.approval !== null &&
            typeof p.approval.approved === "boolean")
        );
      });
}

/**
 * Statuses the paused row can legitimately be in when the resume POST arrives.
 *
 * By then `/api/chat/approve` has usually already flipped `awaiting_approval`
 * to `pending` (approved) or `rejected` (denied) — omitting `rejected` would
 * orphan the row on every denial and append a duplicate placeholder.
 * `awaiting_approval` is kept for a resume that races the approve route.
 *
 * Derived from the repository's own resumable set minus `streaming`, rather
 * than spelled out again: the two answer different questions — the repo asks
 * "may this row be written to", which a live row trivially may, while a resume
 * asks "is this row waiting for me", which a row still mid-stream is not. That
 * one-status difference is the whole distinction, so it is subtracted here
 * where it can be read, instead of hiding in a second hand-maintained list.
 */
const RESUMABLE_ASSISTANT_STATUSES: ReadonlySet<string> = new Set(
  RESUMABLE_STATUSES.filter((status) => status !== "streaming"),
);

/**
 * Locates the assistant row persisted by the original (paused) turn so the
 * resumed stream finalizes into it instead of appending a second placeholder.
 *
 * Matching on "last assistant row" alone was unsafe: a stale or double-posted
 * resume would adopt an already-`completed` row and overwrite a delivered
 * answer. Best-effort either way — a lookup miss falls back to a fresh
 * placeholder.
 */
async function findResumedAssistantMessageId(
  repo: ConversationRepository,
  opts: RunAgentTurnOptions,
): Promise<string | undefined> {
  const loaded = await repo.getWithMessages(
    opts.conversationId,
    opts.workspaceId,
  );
  return matchResult(
    loaded,
    (conv) =>
      conv
        ? V.last(
            (m) =>
              m.role === "assistant" &&
              RESUMABLE_ASSISTANT_STATUSES.has(m.status),
            conv.messages,
          )?.id
        : undefined,
    (error) => {
      logger.warn(
        { err: error.message, conversationId: opts.conversationId },
        "agent.turn: resume row lookup failed; appending a fresh placeholder",
      );
      return undefined;
    },
  );
}

export type ApprovalTransformContext = {
  /**
   * Accumulator for what the model has emitted so far. `onAbort` receives only
   * *finished* steps, so this is the sole place the in-flight step's tokens and
   * tool calls can be captured for persistence on cancellation.
   */
  partial: PartialTurn;
  /** Proposes the pause as this turn's outcome; the settler decides. */
  settle: (outcome: TurnOutcome) => Promise<void>;
};

/**
 * Stream transform that (a) accumulates emitted text so a cancelled turn can
 * still persist what the user already saw, and (b) persists
 * `messages.status = 'awaiting_approval'` (and the proposed `tool_calls`) the
 * moment the SDK emits a tool-approval-request part. The latter is the source
 * of truth for HITL durability — it survives reconnect/restart, so a refresh
 * during the pause can rebuild the approval card from the row.
 *
 * The transform is a passthrough: parts flow through unchanged; the side
 * effect runs on detection and any persistence error is logged and
 * swallowed (degraded durability beats blocking the live UX).
 */
export const makeApprovalPersistenceTransform =
  (ctx: ApprovalTransformContext) => () =>
    new TransformStream<TextStreamPart<ToolSet>, TextStreamPart<ToolSet>>({
      transform(part, controller) {
        controller.enqueue(part);
        if (part.type === "tool-approval-request") {
          // Accumulator bookkeeping stays here — it must happen whichever
          // outcome ends up winning — while the durable write is proposed to
          // the settler as this turn's ending.
          const toolCall = approvalToolCall(part);
          settleToolCall(ctx.partial, toCallRef(part.toolCall), {
            arguments: toolCall.arguments,
            approvalId: toolCall.approvalId,
          });
          void ctx.settle({ kind: "approval-paused", toolCall });
          return;
        }
        accumulatePart(ctx.partial, part);
      },
    });

type ApprovalRequestPart = Extract<
  TextStreamPart<ToolSet>,
  { type: "tool-approval-request" }
>;

/**
 * The paused call as it will be persisted. `approvalId` is what lets a refresh
 * during the pause rebuild a *working* approval card — the rebuilt part needs
 * an id the client can respond against, and the stream part is the only place
 * we ever see it.
 */
const approvalToolCall = (part: ApprovalRequestPart): ToolCall => ({
  ...toCallRef(part.toolCall),
  arguments: isJsonObject(part.toolCall.input) ? part.toolCall.input : {},
  approvalId: part.approvalId,
});

/**
 * Durably records the pause. This is the source of truth for HITL durability —
 * it survives reconnect/restart, so a refresh during the pause can rebuild the
 * approval card from the row.
 */
export async function persistApprovalPause(
  ctx: AgentTurnContext,
  toolCall: ToolCall,
): Promise<void> {
  await ctx.conversationRepo
    .markAwaitingApproval({
      messageId: ctx.row.id,
      conversationId: ctx.opts.conversationId,
      workspaceId: ctx.opts.workspaceId,
      toolCalls: [toolCall],
    })
    .then(
      logSwallow(
        "agent.turn: markAwaitingApproval failed (HITL durability degraded)",
        {
          conversationId: ctx.opts.conversationId,
          messageId: ctx.row.id,
          approvalId: toolCall.approvalId,
        },
      ),
    );
}
