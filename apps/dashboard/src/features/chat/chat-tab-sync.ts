/**
 * Tells the other tabs that a run started in a conversation, so that a tab
 * showing it can join the run. The end needs no message: every joined tab reads
 * it from the stream.
 */

export const CHAT_TAB_CHANNEL = "renkonos-chat";

/** The first event of every run. From then on another tab can find the run. */
export const RUN_ACCEPTED = "run.accepted";

export type ChatTabRunMessage = {
  type: "run-started";
  conversationId: string;
};

export const chatTabRunMessage = (
  conversationId: string,
): ChatTabRunMessage => ({ type: "run-started", conversationId });

export const announceRun = (conversationId: string): void => {
  const channel = new BroadcastChannel(CHAT_TAB_CHANNEL);
  channel.postMessage(chatTabRunMessage(conversationId));
  channel.close();
};

export const isRunStartedIn = (
  conversationId: string,
  data: unknown,
): data is ChatTabRunMessage =>
  typeof data === "object" &&
  data !== null &&
  (data as ChatTabRunMessage).type === "run-started" &&
  (data as ChatTabRunMessage).conversationId === conversationId;
