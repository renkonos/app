import {
  type ChatMiddleware,
  chat,
  maxIterations,
  type StreamChunk,
} from "@tanstack/ai";
import { RUN_INTERRUPTED } from "./live-runs";
import { composeAgentSystem } from "./system-prompt-compose";
import {
  foldChunk,
  newPartialTurn,
  type PartialTurn,
  pausedCalls,
} from "./turn-accumulator";
import { resumedCalls } from "./turn-approval";
import { settleTurn, type TurnOutcome, toMessageUsage } from "./turn-outcome";
import type { AgentTurnContext } from "./turn-types";

/**
 * Takes the tools away on the last allowed step, so hitting the iteration cap
 * never cuts the turn off on a bare tool call with no answer for the user.
 * Removing them is the only way that works everywhere: Ollama's `/api/chat`
 * silently ignores `tool_choice`.
 */
const answerOnLastStep = (max: number): ChatMiddleware => ({
  name: "answer-on-last-step",
  onConfig: (ctx) =>
    ctx.phase === "beforeModel" && max > 1 && ctx.iteration === max - 1
      ? { tools: [] }
      : undefined,
});

const chatStream = (ctx: AgentTurnContext, abortController: AbortController) =>
  chat({
    ...ctx.model,
    middleware: [
      answerOnLastStep(ctx.settings.agent.maxIterations),
      ...(ctx.model.middleware ?? []),
    ],
    threadId: ctx.opts.conversationId,
    runId: ctx.opts.runId,
    parentRunId: ctx.opts.parentRunId,
    resume: ctx.opts.resume,
    systemPrompts: [
      composeAgentSystem({
        workspaceTypes: ctx.workspaceTypes,
        timezone: ctx.workspaceTimezone,
        references: ctx.references,
        ...(ctx.basePrompt ? { basePrompt: ctx.basePrompt } : {}),
      }),
    ],
    messages: ctx.messages,
    tools: ctx.tools,
    agentLoopStrategy: maxIterations(ctx.settings.agent.maxIterations),
    abortController,
  }) as AsyncIterable<StreamChunk>;

/**
 * What the browser gets for a chunk; `null` keeps it on the server.
 *
 * Every id becomes the assistant row's id, so the turn is one message however
 * many steps it took, and the live message has the id a reload gives it. The
 * dropped kinds are a second copy of the history, and the Claude sandbox's own
 * events, which carry paths of this machine.
 */
const toClientChunk = (
  ctx: AgentTurnContext,
  partial: PartialTurn,
  chunk: StreamChunk,
): StreamChunk | null => {
  switch (chunk.type) {
    case "MESSAGES_SNAPSHOT":
    case "CUSTOM":
    case "ACTIVITY_SNAPSHOT":
    case "ACTIVITY_DELTA":
      return null;
    case "TEXT_MESSAGE_START":
      return {
        ...chunk,
        messageId: ctx.row.id,
        metadata: { ...chunk.metadata, model: ctx.messageModel },
      };
    case "TOOL_CALL_START":
      return { ...chunk, parentMessageId: ctx.row.id };
    case "RUN_FINISHED":
      // `getAgentModelInfo` serves `contextLength`, hence null here.
      return {
        ...chunk,
        metadata: {
          ...chunk.metadata,
          usage: toMessageUsage(partial.usage, null),
        },
      };
    default:
      return "messageId" in chunk ? { ...chunk, messageId: ctx.row.id } : chunk;
  }
};

const WORD_DELAY_MS = 10;

/**
 * Cuts a burst of text into words. Local models emit a whole sentence and then
 * stall, which reads as jank. This is display only: the turn has already
 * folded the full delta, so a cancel never loses text that waits here.
 */
async function* smoothWords(
  chunk: StreamChunk,
  signal: AbortSignal,
): AsyncGenerator<StreamChunk> {
  const words =
    chunk.type === "TEXT_MESSAGE_CONTENT"
      ? (chunk.delta.match(/\s*\S+\s*|\s+/g) ?? [])
      : [];
  if (chunk.type !== "TEXT_MESSAGE_CONTENT" || words.length < 2) {
    yield chunk;
    return;
  }
  for (const delta of words) {
    if (signal.aborted) return;
    yield { ...chunk, delta };
    await Bun.sleep(WORD_DELAY_MS);
  }
}

/**
 * The stream, until the abort. A running tool holds back the next chunk and may
 * ignore the signal, so a stopped turn must not wait for it.
 */
async function* untilAborted(
  stream: AsyncIterable<StreamChunk>,
  signal: AbortSignal,
): AsyncGenerator<StreamChunk> {
  const iterator = stream[Symbol.asyncIterator]();
  const { promise: aborted, resolve } = Promise.withResolvers<null>();
  const onAbort = () => resolve(null);
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) onAbort();
  try {
    while (true) {
      const step = await Promise.race([iterator.next(), aborted]);
      if (!step || step.done) return;
      yield step.value;
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    // Not awaited: it waits for the running tool. The turn has ended, so a late
    // failure has no reader.
    iterator.return?.().catch(() => {});
  }
}

const isRunEnd = ({ type }: StreamChunk): boolean =>
  type === "RUN_FINISHED" || type === "RUN_ERROR";

const outcomeOf = (partial: PartialTurn): TurnOutcome =>
  partial.error !== undefined
    ? { kind: "errored", error: partial.error }
    : pausedCalls(partial).length > 0
      ? { kind: "approval-paused" }
      : { kind: "finished" };

/**
 * Starts the turn's stream and owns its ending: exactly one outcome is
 * written, before the client learns that the run ended.
 *
 * A cancellation is written at once, from the abort event, because a provider
 * can take a while to notice it. Cancelling is the caller's `signal`, or the
 * consumer going away.
 */
export function streamAgentTurn(
  ctx: AgentTurnContext,
): AsyncGenerator<StreamChunk> {
  const partial = newPartialTurn(resumedCalls(ctx));
  const controller = new AbortController();
  const { signal } = controller;
  let canceled: Promise<void> | undefined;
  const onAbort = () => {
    canceled = settleTurn(ctx, partial, {
      kind: "aborted",
      interrupted: signal.reason === RUN_INTERRUPTED,
    });
  };
  signal.addEventListener("abort", onAbort, { once: true });

  // Listening starts here and not in the generator, which does not run until
  // someone reads it: a client that left before that still settles the row.
  const cancel = () => controller.abort(ctx.opts.signal?.reason);
  if (ctx.opts.signal?.aborted) cancel();
  ctx.opts.signal?.addEventListener("abort", cancel, { once: true });

  /** From here on the ending is decided, and a late abort must not change it. */
  const settleOnce = async (outcome: TurnOutcome): Promise<void> => {
    if (signal.aborted) return canceled;
    signal.removeEventListener("abort", onAbort);
    await settleTurn(ctx, partial, outcome);
  };

  // openai-compatible may be a local server (LM Studio, llama.cpp), so only
  // OpenRouter, whose streams are even, skips the smoothing.
  const smooth = ctx.messageModel?.provider !== "openrouter";

  async function* run(): AsyncGenerator<StreamChunk> {
    let ended = false;
    // The client reloads the conversation when it sees the run end, so that
    // chunk waits until the row is written.
    let runEnd: StreamChunk | undefined;
    try {
      const chunks = untilAborted(chatStream(ctx, controller), signal);
      for await (const chunk of chunks) {
        if (signal.aborted) break;
        foldChunk(partial, chunk);
        const visible = toClientChunk(ctx, partial, chunk);
        if (!visible) continue;
        if (runEnd) yield runEnd;
        runEnd = isRunEnd(visible) ? visible : undefined;
        if (runEnd) continue;
        if (smooth) yield* smoothWords(visible, signal);
        else yield visible;
      }
      ended = true;
      await settleOnce(outcomeOf(partial));
      if (runEnd && !signal.aborted) yield runEnd;
    } catch (error) {
      ended = true;
      await settleOnce({ kind: "errored", error });
      if (!signal.aborted) throw error;
    } finally {
      if (!ended) cancel();
      ctx.opts.signal?.removeEventListener("abort", cancel);
      await canceled;
    }
  }
  return run();
}
