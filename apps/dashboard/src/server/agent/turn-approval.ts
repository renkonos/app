import { V } from "@authaz/vorpal-ts/fn";
import { match } from "@onrails/result";
import {
  logger,
  logSwallow,
  type Message,
  type ToolCall,
} from "@renkonos/core";
import {
  type ConversationRepository,
  RESUMABLE_STATUSES,
} from "@renkonos/storage";
import type { RunAgentResumeItem } from "@tanstack/ai";
import { isJsonObject, parseJson } from "./turn-accumulator";
import {
  type AgentTurnContext,
  isResume,
  type RunAgentTurnOptions,
  type TurnRow,
} from "./turn-types";

/**
 * Classifies this turn into one of the three {@link TurnRow} cases, doing the
 * resume lookup only when the request actually is one.
 */
export async function resolveTurnRow(
  repo: ConversationRepository,
  opts: RunAgentTurnOptions,
): Promise<TurnRow> {
  if (!opts.resume?.length) {
    return { kind: "fresh", id: crypto.randomUUID() };
  }
  const adopted = await findResumedAssistantRow(repo, opts);
  return adopted === undefined
    ? { kind: "resume-orphaned", id: crypto.randomUUID() }
    : {
        kind: "resume-adopted",
        id: adopted.id,
        toolCalls: withDenials(adopted.toolCalls ?? [], opts.resume),
      };
}

const isDenial = ({ payload }: RunAgentResumeItem): boolean =>
  isJsonObject(payload) && payload.approved === false;

/**
 * Marks the calls that the user just denied. The run reports a denial only
 * after the approved calls of the same step end, and until then another tab
 * would show the denied call as running.
 */
const withDenials = (
  calls: ToolCall[],
  resume: readonly RunAgentResumeItem[],
): ToolCall[] => {
  const denied = new Set(
    resume.filter(isDenial).map(({ interruptId }) => interruptId),
  );
  return calls.map((call) =>
    denied.has(approvalIdOf(call.id)) ? { ...call, state: "denied" } : call,
  );
};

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
async function findResumedAssistantRow(
  repo: ConversationRepository,
  opts: RunAgentTurnOptions,
): Promise<Message | undefined> {
  const loaded = await repo.getWithMessages(
    opts.conversationId,
    opts.workspaceId,
  );
  return match(
    loaded,
    (conv) =>
      conv
        ? V.last(
            (m) =>
              m.role === "assistant" &&
              RESUMABLE_ASSISTANT_STATUSES.has(m.status),
            conv.messages,
          )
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

/** The engine's interrupt id for a call that waits for approval. */
const approvalIdOf = (toolCallId: string): string => `approval_${toolCallId}`;

/**
 * The turn's calls so far. The earlier request announced them, so the resumed
 * stream carries only the results of the calls this request answers. The row
 * also has the calls that ended before the pause, and the save at the end of
 * the run replaces its list, so those must be here too.
 */
export const resumedCalls = ({
  row,
  opts,
  messages,
}: Pick<AgentTurnContext, "row" | "opts" | "messages">): ToolCall[] => {
  if (!isResume(row)) return [];
  if (row.kind === "resume-adopted" && row.toolCalls.length > 0) {
    return row.toolCalls.map(({ approvalId: _, ...call }) => call);
  }
  const answered = new Set(opts.resume?.map((item) => item.interruptId));
  return messages
    .flatMap((message) => message.toolCalls ?? [])
    .filter((call) => answered.has(approvalIdOf(call.id)))
    .map((call) => {
      const args = parseJson(call.function.arguments);
      return {
        id: call.id,
        name: call.function.name,
        arguments: isJsonObject(args) ? args : {},
        state: "unresolved",
      };
    });
};

/**
 * Durably records the pause. This is the source of truth for HITL durability —
 * it survives reconnect/restart, so a refresh during the pause can rebuild the
 * approval card from the row. A paused call carries the `approvalId` the
 * client answers with; the turn's other calls keep their results.
 */
export async function persistApprovalPause(
  ctx: AgentTurnContext,
  toolCalls: ToolCall[],
): Promise<void> {
  await ctx.conversationRepo
    .markAwaitingApproval({
      messageId: ctx.row.id,
      conversationId: ctx.opts.conversationId,
      workspaceId: ctx.opts.workspaceId,
      toolCalls,
    })
    .then(
      logSwallow(
        "agent.turn: markAwaitingApproval failed (HITL durability degraded)",
        {
          conversationId: ctx.opts.conversationId,
          messageId: ctx.row.id,
        },
      ),
    );
}
