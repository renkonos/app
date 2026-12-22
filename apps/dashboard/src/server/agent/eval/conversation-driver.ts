import { isErr } from "@onrails/result";
import type { Message } from "@renkonos/core";
import type { ConversationRepository } from "@renkonos/storage";
import type { UIMessage } from "@tanstack/ai";
import { dtosToUIMessages } from "~/features/chat/message-mapping";
import { type AgentTurnDeps, runAgentTurn } from "./../turn";
import {
  type ConversationViolation,
  checkConversationInvariants,
} from "./conversation-invariants";

/**
 * Drives a real multi-turn conversation through `runAgentTurn` (#236).
 *
 * Nothing in the repo exercised the agent loop before this: the HotPot and
 * LongMemEval harnesses both construct `SearchService` and call `.search()`,
 * so every change to context handling, tool lifecycle, iteration caps and
 * compaction shipped covered by unit tests alone. Single-question retrieval
 * evals structurally cannot express the property that matters here, which is
 * answer quality *as a function of conversation state*.
 *
 * The load-bearing decision is that history is rebuilt from **persisted rows**
 * between every turn — `getWithMessages` → `dtosToUIMessages`, the exact path
 * a browser reload takes — rather than accumulated in memory. Keeping an
 * in-memory transcript would be simpler and would test less: a turn that
 * persists a tool call without its result looks fine in memory and poisons
 * every later turn once replayed (#232). Round-tripping through Postgres each
 * turn is what makes that visible.
 *
 * Runs `runAgentTurn` in-process rather than over HTTP. The route
 * (`/api/chat/stream`) adds session auth and a request envelope check on top
 * of this call and nothing else, so driving it would cost a booted server and
 * buy no coverage of the loop.
 */

/** What one driven turn did, for scoring and for reading a bad run. */
export type DrivenTurn = {
  /** 0-based index in the scripted conversation. */
  index: number;
  userText: string;
  /** Final assistant text; "" when the turn produced none. */
  assistantText: string;
  /** Tool names the turn called, in order, including repeats. */
  toolNames: string[];
  /**
   * UIMessages replayed into this turn — the rehydrated history, excluding
   * the new user message. Depth, for the degradation arms.
   */
  historyLength: number;
  /** Structural defects visible after this turn; see the invariants module. */
  violations: ConversationViolation[];
};

export type DriveConversationOptions = {
  conversationId: string;
  workspaceId: string;
  /** User messages to send, in order. One turn each. */
  userTurns: readonly string[];
  conversationRepo: ConversationRepository;
  /**
   * Full dependency bundle. Required: the driver never falls back to
   * production resolution, so a harness can't silently run against whatever
   * model the dev settings happen to point at.
   */
  deps: AgentTurnDeps;
  signal?: AbortSignal;
};

const userMessage = (text: string): UIMessage => ({
  id: crypto.randomUUID(),
  role: "user",
  parts: [{ type: "text", content: text }],
});

/** Reload the persisted conversation, or throw with the repo's error. */
async function loadMessages(
  repo: ConversationRepository,
  conversationId: string,
  workspaceId: string,
): Promise<Message[]> {
  const loaded = await repo.getWithMessages(conversationId, workspaceId);
  if (isErr(loaded)) throw loaded.error;
  if (!loaded.value) {
    throw new Error(`conversation ${conversationId} not found`);
  }
  return loaded.value.messages;
}

/**
 * The turn saves its row before the stream closes, but a failed write is only
 * logged, so the driver still waits for the row to leave `streaming`.
 */
const SETTLE_TIMEOUT_MS = 10_000;
const SETTLE_POLL_MS = 25;

async function awaitSettled(
  repo: ConversationRepository,
  conversationId: string,
  workspaceId: string,
  priorCount: number,
): Promise<Message[]> {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  let latest: Message[] = [];
  while (Date.now() < deadline) {
    latest = await loadMessages(repo, conversationId, workspaceId);
    const settled =
      latest.length > priorCount &&
      !latest.some((m) => m.status === "streaming");
    if (settled) return latest;
    await new Promise((resolve) => setTimeout(resolve, SETTLE_POLL_MS));
  }
  throw new Error(
    `turn did not settle within ${SETTLE_TIMEOUT_MS}ms (${latest.length} rows, ` +
      `${latest.filter((m) => m.status === "streaming").length} still streaming)`,
  );
}

/** Tool names an assistant row called, in persisted order. */
const toolNamesOf = (messages: readonly Message[], since: number): string[] =>
  messages
    .filter((m) => m.position > since && m.role === "assistant")
    .flatMap((m) => (m.toolCalls ?? []).map((call) => call.name));

/**
 * Sends one user message against the conversation's persisted history and
 * returns what the turn did. Exported so a harness can interleave assertions
 * (or a corpus mutation) between turns rather than only at the end.
 */
export async function driveTurn(
  opts: DriveConversationOptions,
  userText: string,
  index: number,
): Promise<DrivenTurn> {
  const before = await loadMessages(
    opts.conversationRepo,
    opts.conversationId,
    opts.workspaceId,
  );
  const history = dtosToUIMessages(before);
  const highWaterMark = before.reduce(
    (max, m) => Math.max(max, m.position),
    -1,
  );

  const turn = await runAgentTurn(
    {
      conversationId: opts.conversationId,
      workspaceId: opts.workspaceId,
      uiMessages: [...history, userMessage(userText)],
      ...(opts.signal ? { signal: opts.signal } : {}),
    },
    opts.deps,
  );
  if (isErr(turn)) {
    throw new Error(`turn ${index} failed: ${turn.error.message}`);
  }

  // Draining the stream is what runs and persists the turn. A failure arrives
  // as a chunk, so a scored conversation has to turn it back into a throw.
  let failure: string | undefined;
  for await (const chunk of turn.value.stream) {
    if (chunk.type === "RUN_ERROR") failure = chunk.message;
  }

  const after = await awaitSettled(
    opts.conversationRepo,
    opts.conversationId,
    opts.workspaceId,
    before.length,
  );

  if (failure !== undefined)
    throw new Error(`turn ${index} failed: ${failure}`);

  return {
    index,
    userText,
    assistantText:
      after
        .filter((m) => m.position > highWaterMark && m.role === "assistant")
        .at(-1)?.content ?? "",
    toolNames: toolNamesOf(after, highWaterMark),
    historyLength: history.length,
    violations: checkConversationInvariants(after),
  };
}

/**
 * Runs a scripted conversation end to end. Turns are strictly sequential —
 * each one's history is the previous one's persisted output, which is the
 * whole point.
 */
export async function driveConversation(
  opts: DriveConversationOptions,
): Promise<DrivenTurn[]> {
  const results: DrivenTurn[] = [];
  for (const [index, userText] of opts.userTurns.entries()) {
    results.push(await driveTurn(opts, userText, index));
  }
  return results;
}
