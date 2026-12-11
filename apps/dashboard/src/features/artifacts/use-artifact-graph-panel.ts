import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import {
  extractionQueryKeys,
  useArtifactExtraction,
} from "~/hooks/use-artifact-extraction";
import { type ArtifactDetailStats, getArtifactStats } from "~/server/services";
import {
  type ArtifactGraphPanelMode,
  deriveArtifactGraphPanelMode,
} from "./artifact-graph-panel-mode";

export type ArtifactGraphPanelState = {
  statsLoading: boolean;
  stats: ArtifactDetailStats | undefined;
  /** Single source of truth for what the body/action row render. */
  mode: ArtifactGraphPanelMode;
  errorMessage: string | null;
  dismissError: () => void;
  extract: () => void;
  forceExtract: () => void;
  cancel: () => void;
};

export function useArtifactGraphPanel(
  workspaceId: string,
  artifactId: string,
): ArtifactGraphPanelState {
  const qc = useQueryClient();
  const statsKey = extractionQueryKeys.artifactStats(workspaceId, artifactId);

  const statsQuery = useQuery<ArtifactDetailStats>({
    queryKey: statsKey,
    queryFn: () => getArtifactStats({ data: { workspaceId, artifactId } }),
    refetchOnWindowFocus: false,
  });

  const extraction = useArtifactExtraction(workspaceId, artifactId);
  const { run, startMutation } = extraction;

  const stats = statsQuery.data;
  const hasGraph =
    !!stats && (stats.entityCount > 0 || stats.relationCount > 0);

  const startError =
    startMutation.data && !startMutation.data.ok
      ? startMutation.data.error
      : null;
  const runError =
    run?.status === "failed" ? (run.errorMessage ?? "Extraction failed") : null;
  const errorMessage = startError ?? runError;

  useEffect(() => {
    if (run?.status === "running" && startMutation.error) {
      startMutation.reset();
    }
  }, [run?.status, startMutation]);

  const mode = deriveArtifactGraphPanelMode({
    run,
    hasGraph,
    starting: extraction.isStarting,
    cancelPending: extraction.isCancelPending,
    progressLoading: extraction.progressQuery.isLoading,
  });

  const dismissError = () => {
    startMutation.reset();
    qc.invalidateQueries({
      queryKey: extractionQueryKeys.progress(workspaceId, artifactId),
    });
  };

  return {
    statsLoading: statsQuery.isLoading,
    stats,
    mode,
    errorMessage,
    dismissError,
    extract: () => extraction.start(false),
    forceExtract: () => extraction.start(true),
    cancel: extraction.cancel,
  };
}
