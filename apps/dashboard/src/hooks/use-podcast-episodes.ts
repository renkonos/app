import type { PodcastLengthPreset } from "@renkonos/core";
import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { fetchServerList } from "~/server/response";
import {
  getPodcastCapabilityStatus,
  listPodcastEpisodes,
  listPodcastEpisodesForConversation,
  type PodcastCapability,
  type PodcastEpisodeDto,
  type StartPodcastOutcome,
  startPodcast,
} from "~/server/services";

/** An episode row changes on every rendered turn, so a running list is
 * re-read often; a finished one never changes and stops polling. */
const ACTIVE_POLL_MS = 1500;

export const conversationEpisodesQueryKey = (
  workspaceId: string,
  conversationId: string,
) => ["podcast-episodes", workspaceId, "conversation", conversationId] as const;

export const workspaceEpisodesQueryKey = (workspaceId: string) =>
  ["podcast-episodes", workspaceId] as const;

const pollWhileRunning = (episodes: PodcastEpisodeDto[] | undefined) =>
  episodes?.some((e) => e.status === "running") ? ACTIVE_POLL_MS : false;

export const useConversationEpisodes = (
  workspaceId: string,
  conversationId: string,
  enabled: boolean,
): UseQueryResult<PodcastEpisodeDto[]> =>
  useQuery({
    queryKey: conversationEpisodesQueryKey(workspaceId, conversationId),
    queryFn: () =>
      fetchServerList(() =>
        listPodcastEpisodesForConversation({
          data: { workspaceId, conversationId },
        }),
      ),
    enabled,
    refetchInterval: (query) => pollWhileRunning(query.state.data),
  });

export const useWorkspaceEpisodes = (
  workspaceId: string,
  enabled: boolean,
): UseQueryResult<PodcastEpisodeDto[]> =>
  useQuery({
    queryKey: workspaceEpisodesQueryKey(workspaceId),
    queryFn: () =>
      fetchServerList(() => listPodcastEpisodes({ data: { workspaceId } })),
    enabled,
    refetchInterval: (query) => pollWhileRunning(query.state.data),
  });

/** Whether the TTS sidecar is configured. Static for a process, so it never
 * refetches on its own. */
export const usePodcastCapability = (
  enabled: boolean,
): UseQueryResult<PodcastCapability> =>
  useQuery({
    queryKey: ["podcast-capability"],
    queryFn: () => getPodcastCapabilityStatus(),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });

export type StartPodcastVars = {
  workspaceId: string;
  conversationId?: string;
  topic?: string;
  focus?: string;
  lengthPreset?: PodcastLengthPreset;
};

export function useStartPodcast(): UseMutationResult<
  StartPodcastOutcome,
  Error,
  StartPodcastVars
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: StartPodcastVars) => startPodcast({ data: vars }),
    onSuccess: (result, vars) => {
      if (result.kind === "unavailable") {
        toast.error("Couldn't start the audio overview", {
          description: result.error,
        });
        return;
      }
      if (result.kind === "already-running") {
        toast.message("An episode is already generating", {
          description: result.episode.title,
        });
      }
      // One prefix invalidates both the workspace list and any conversation's.
      qc.invalidateQueries({
        queryKey: workspaceEpisodesQueryKey(vars.workspaceId),
      });
    },
    onError: (err) => {
      toast.error("Couldn't start the audio overview", {
        description: err.message,
      });
    },
  });
}
