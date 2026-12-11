/**
 * Cross-tab busy signal for the active conversation.
 *
 * Primary tab owns the Chat stream; secondaries only learn "busy" so they can
 * show Working chrome and poll the loader. No shared Chat instance.
 */

export const CHAT_TAB_CHANNEL = "renkonos-chat";

export type ChatTabBusyMessage = {
  type: "busy";
  conversationId: string;
  busy: boolean;
};

export const isChatTabBusyMessage = (
  data: unknown,
): data is ChatTabBusyMessage =>
  typeof data === "object" &&
  data !== null &&
  (data as ChatTabBusyMessage).type === "busy" &&
  typeof (data as ChatTabBusyMessage).conversationId === "string" &&
  typeof (data as ChatTabBusyMessage).busy === "boolean";

/**
 * Pure reduce: apply one remote busy event for `conversationId`.
 * Events for other conversations leave state unchanged.
 */
export const remoteBusyForConversation = (
  conversationId: string,
  event: ChatTabBusyMessage,
  currentRemoteBusy: boolean,
): boolean =>
  event.conversationId === conversationId ? event.busy : currentRemoteBusy;

export const chatTabBusyMessage = (
  conversationId: string,
  busy: boolean,
): ChatTabBusyMessage => ({
  type: "busy",
  conversationId,
  busy,
});
