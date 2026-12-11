import type { PodcastEpisode } from "@renkonos/core";

/** Where a card is rendered: the chat's Studio popover already scopes to one
 * conversation, the workspace page lists them all. */
export type EpisodeCardContext = "workspace" | "conversation";

export type EpisodeOrigin =
  | { kind: "this-conversation" }
  | { kind: "chat"; conversationId: string }
  | { kind: "deleted-chat" }
  | { kind: "topic" };

/**
 * `contextOrigin` is the durable fact; `conversationId` is `set null` when the
 * chat is deleted, so it only decides whether there is anything to link to.
 */
export const episodeOrigin = (
  episode: Pick<PodcastEpisode, "contextOrigin" | "conversationId">,
  context: EpisodeCardContext,
): EpisodeOrigin => {
  if (episode.contextOrigin === "search") return { kind: "topic" };
  if (context === "conversation") return { kind: "this-conversation" };
  return episode.conversationId
    ? { kind: "chat", conversationId: episode.conversationId }
    : { kind: "deleted-chat" };
};
