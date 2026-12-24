import { useQuery } from "@tanstack/react-query";
import { useAppState } from "~/providers/app-state";
import { getArtifact } from "~/server/services";

type ChatArtifactOptions = {
  /** Read it again on mount: a title may be old, a value to approve may not. */
  readonly fresh?: boolean;
};

/** The source behind an id in the thread. One fetch for all its mentions. */
export const useChatArtifact = (
  artifactId: string | undefined,
  { fresh = false }: ChatArtifactOptions = {},
) => {
  const { workspaceId } = useAppState();
  return useQuery({
    queryKey: ["chat-artifact", workspaceId, artifactId],
    queryFn: () =>
      artifactId ? getArtifact({ data: { workspaceId, artifactId } }) : null,
    enabled: artifactId !== undefined,
    staleTime: fresh ? 0 : Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  }).data;
};
