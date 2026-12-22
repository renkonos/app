/**
 * Tells the other tabs that a run started in a conversation, so that a tab
 * showing it can join the run. The end needs no message: every joined tab reads
 * it from the stream.
 */

export const CHAT_TAB_CHANNEL = "renkonos-chat";

export type ChatTabRunMessage = {
  type: "run-started";
  conversationId: string;
};

export const chatTabRunMessage = (
  conversationId: string,
): ChatTabRunMessage => ({ type: "run-started", conversationId });

export const isRunStartedIn = (
  conversationId: string,
  data: unknown,
): data is ChatTabRunMessage =>
  typeof data === "object" &&
  data !== null &&
  (data as ChatTabRunMessage).type === "run-started" &&
  (data as ChatTabRunMessage).conversationId === conversationId;
