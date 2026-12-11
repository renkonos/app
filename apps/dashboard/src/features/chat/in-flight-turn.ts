import type { MessageDto } from "~/server/services";

/**
 * True when the loader still has an assistant row mid-generation.
 * Used after hard refresh (SPA Chat cache empty) so the Working /
 * Thinking chrome can stay up until the row settles.
 */
export const hasInFlightAssistantTurn = (
  messages: readonly MessageDto[],
): boolean =>
  messages.some((m) => m.role === "assistant" && m.status === "streaming");
