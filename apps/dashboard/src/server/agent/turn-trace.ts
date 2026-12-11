import { logSwallow } from "@renkonos/core";
import type { QueryTraceRepository } from "@renkonos/storage";
import type { CompactionOutcome } from "./context-compaction";
import type { AgentTurnContext } from "./turn-types";

/**
 * Records this turn's generation event (#110), keyed by `ctx.traceId` so it
 * correlates with the retrieval events emitted by the turn's search calls.
 * Fire-and-forget: never blocks or breaks the response path.
 */
type CompactionTraceInput = {
  traceId: string;
  workspaceId: string;
  contextLength: number | null;
  outcome: CompactionOutcome;
};

/**
 * Records what compaction dropped, under the turn's own `traceId`. Silent when
 * nothing was elided — a trace row per turn would drown the signal. Detached
 * and swallowed like the other trace writes.
 */
export function recordCompactionTrace(
  repo: QueryTraceRepository | undefined,
  input: CompactionTraceInput,
): void {
  if (
    !repo ||
    (input.outcome.elidedResults === 0 && input.outcome.droppedMessages === 0)
  )
    return;
  void repo
    .insert({
      traceId: input.traceId,
      workspaceId: input.workspaceId,
      kind: "compaction",
      query: null,
      payload: {
        kind: "compaction",
        estimatedTokensBefore: input.outcome.estimatedTokensBefore,
        estimatedTokensAfter: input.outcome.estimatedTokensAfter,
        elidedResults: input.outcome.elidedResults,
        watermarkIndex: input.outcome.watermarkIndex,
        contextLength: input.contextLength,
        droppedMessages: input.outcome.droppedMessages,
      },
    })
    .then(
      logSwallow("agent.turn: compaction trace failed", {
        traceId: input.traceId,
      }),
    );
}

export function recordGenerationTrace(
  ctx: AgentTurnContext,
  answer: string,
): void {
  const repo = ctx.queryTraceRepo;
  if (!repo) return;
  // Hashing serializes the whole prompt, so it happens inside the deferred
  // chain rather than synchronously on the response path.
  void Promise.resolve()
    .then(() => Bun.hash(JSON.stringify(ctx.messages)).toString(16))
    .then((promptHash) =>
      repo.insert({
        traceId: ctx.traceId,
        workspaceId: ctx.opts.workspaceId,
        kind: "generation",
        query: ctx.userText || null,
        payload: {
          kind: "generation",
          model: ctx.messageModel?.modelId ?? null,
          promptHash,
          answer,
          latencyMs: null,
        },
      }),
    )
    .then(
      logSwallow("agent.turn: generation trace failed", {
        traceId: ctx.traceId,
      }),
    );
}
