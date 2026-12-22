/**
 * The chat runs this process is producing, one per conversation.
 *
 * This is the truth for "is it busy": a row's `streaming` status outlives a
 * crash, this list does not. It sits on `globalThis` because the built server
 * and `scripts/serve.ts` load separate copies of this module, and so does a
 * Vite reload.
 *
 * shortcut: one process only; a second dashboard process needs a shared store.
 */
export type LiveRun = {
  runId: string;
  signal: AbortSignal;
  /** Frees the conversation. Safe to call more than once. */
  release: () => void;
};

type Entry = {
  runId: string;
  controller: AbortController;
  released: Promise<void>;
};

const KEY = Symbol.for("renkonos.chat.live-runs");
const store = globalThis as { [KEY]?: Map<string, Entry> };
store[KEY] ??= new Map();
const runs = store[KEY];

/** Abort reason of a run that ends because the server stops. */
export const RUN_INTERRUPTED = "renkonos:server-stopping";

/** Claims the conversation, or returns `null` when a run already has it. */
export const startLiveRun = (
  conversationId: string,
  runId: string,
): LiveRun | null => {
  if (runs.has(conversationId)) return null;
  const controller = new AbortController();
  const { promise, resolve } = Promise.withResolvers<void>();
  const entry: Entry = { runId, controller, released: promise };
  runs.set(conversationId, entry);
  return {
    runId,
    signal: controller.signal,
    release: () => {
      if (runs.get(conversationId) === entry) runs.delete(conversationId);
      resolve();
    },
  };
};

export const liveRunId = (conversationId: string): string | null =>
  runs.get(conversationId)?.runId ?? null;

export const liveConversationIds = (): string[] => [...runs.keys()];

/**
 * Stops a run on the user's request: this run, or any when none is named. The
 * conversation is free at once, because a provider can take a while to notice
 * the abort.
 */
export const cancelLiveRun = (
  conversationId: string,
  runId?: string,
): boolean => {
  const entry = runs.get(conversationId);
  if (!entry || (runId !== undefined && entry.runId !== runId)) return false;
  runs.delete(conversationId);
  entry.controller.abort();
  return true;
};

/** For a stopping process: ends every run and waits until its row is saved. */
export const interruptLiveRuns = async (timeoutMs = 3_000): Promise<void> => {
  const entries = [...runs.values()];
  if (entries.length === 0) return;
  for (const { controller } of entries) controller.abort(RUN_INTERRUPTED);
  await Promise.race([
    Promise.all(entries.map(({ released }) => released)),
    Bun.sleep(timeoutMs),
  ]);
};
