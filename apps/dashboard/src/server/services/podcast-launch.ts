import {
  type PodcastEpisode,
  PodcastLengthPresetSchema,
  WorkspaceIdSchema,
} from "@renkonos/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "~/server/middleware/session";
import {
  getEpisode,
  getPodcastCapability,
  listEpisodesForConversation,
  listEpisodesForWorkspace,
  type PodcastCapability,
  type StartPodcastOutcome,
  startPodcastRun,
} from "./podcast-runner";

export type { PodcastCapability, StartPodcastOutcome };
export type PodcastEpisodeDto = PodcastEpisode;

export const getPodcastCapabilityStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async (): Promise<PodcastCapability> => getPodcastCapability());

/**
 * Either a conversation (the Studio path) or a topic (the standalone path)
 * identifies the source material; length is a preset, never a turn count —
 * turns are an implementation detail of the script schema.
 */
const StartPodcastInputSchema = z
  .object({
    workspaceId: WorkspaceIdSchema,
    conversationId: z.uuid().optional(),
    topic: z.string().min(1).optional(),
    focus: z.string().max(1000).optional(),
    lengthPreset: PodcastLengthPresetSchema.optional(),
  })
  .strict()
  .refine((data) => Boolean(data.conversationId ?? data.topic), {
    message: "either conversationId or topic is required",
  });

export const startPodcast = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: z.input<typeof StartPodcastInputSchema>) =>
    StartPodcastInputSchema.parse(data),
  )
  .handler(
    async ({ data }): Promise<StartPodcastOutcome> => startPodcastRun(data),
  );

const EpisodeKeyInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  episodeId: z.uuid(),
});

/** The row is the progress snapshot — polling reads it back. */
export const getPodcastEpisode = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: z.infer<typeof EpisodeKeyInputSchema>) =>
    EpisodeKeyInputSchema.parse(data),
  )
  .handler(
    async ({ data }): Promise<PodcastEpisodeDto | null> =>
      getEpisode(data.episodeId, data.workspaceId),
  );

const ConversationEpisodesInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  conversationId: z.uuid(),
});

export const listPodcastEpisodesForConversation = createServerFn({
  method: "GET",
})
  .middleware([authMiddleware])
  .validator((data: z.infer<typeof ConversationEpisodesInputSchema>) =>
    ConversationEpisodesInputSchema.parse(data),
  )
  .handler(
    async ({ data }): Promise<PodcastEpisodeDto[]> =>
      listEpisodesForConversation(data.conversationId, data.workspaceId),
  );

const WorkspaceEpisodesInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
});

export const listPodcastEpisodes = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: z.infer<typeof WorkspaceEpisodesInputSchema>) =>
    WorkspaceEpisodesInputSchema.parse(data),
  )
  .handler(
    async ({ data }): Promise<PodcastEpisodeDto[]> =>
      listEpisodesForWorkspace(data.workspaceId),
  );
