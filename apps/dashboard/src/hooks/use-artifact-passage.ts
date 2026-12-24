import { useQuery } from "@tanstack/react-query";
import { getArtifactPassage } from "~/server/services";

type ArtifactPassageKey = {
  readonly workspaceId: string;
  readonly artifactId: string;
  /** Undefined when nothing is cited: then nothing is read. */
  readonly chunkIndex: number | undefined;
};

/** The cited words: undefined until they are read, null if they are gone. */
export const useArtifactPassage = ({
  workspaceId,
  artifactId,
  chunkIndex,
}: ArtifactPassageKey): string | null | undefined =>
  useQuery({
    queryKey: ["artifact-passage", workspaceId, artifactId, chunkIndex],
    queryFn: () =>
      chunkIndex === undefined
        ? null
        : getArtifactPassage({ data: { workspaceId, artifactId, chunkIndex } }),
    enabled: chunkIndex !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
  }).data;
