import type {
  ExtractionProgressCounts,
  ExtractionRunState,
  ExtractionRunSummary,
} from "~/server/services";

/**
 * What the panel is doing right now, as a discriminated union so the
 * illegal combinations the old boolean soup allowed (running+resumable,
 * empty+re-extract, …) are unrepresentable and rendering can match
 * exhaustively.
 */
export type ArtifactGraphPanelMode =
  | {
      kind: "running";
      startedAtMs: number;
      progress: ExtractionProgressCounts;
      /** Abort signal fired, workers still draining — show "Pausing…". */
      canceling: boolean;
      /** Cancel RPC still in flight. */
      cancelPending: boolean;
    }
  | {
      /** Canceled mid-run with chunks left — resumable. */
      kind: "paused";
      chunksExtracted: number;
      chunksTotal: number;
      starting: boolean;
    }
  | { kind: "empty"; starting: boolean; progressLoading: boolean }
  | {
      kind: "extracted";
      starting: boolean;
      /** Present right after a successful run, for the summary row. */
      lastSuccess: ExtractionRunSummary | null;
    };

export type ArtifactGraphPanelModeInputs = {
  run: ExtractionRunState | undefined;
  hasGraph: boolean;
  starting: boolean;
  cancelPending: boolean;
  progressLoading: boolean;
};

export function deriveArtifactGraphPanelMode(
  inputs: ArtifactGraphPanelModeInputs,
): ArtifactGraphPanelMode {
  const { run, hasGraph, starting, cancelPending, progressLoading } = inputs;

  if (run?.status === "running") {
    return {
      kind: "running",
      startedAtMs: run.startedAtMs,
      progress: run.progress,
      canceling: run.canceling,
      cancelPending,
    };
  }

  if (
    run?.status === "canceled" &&
    run.progress.chunksTotal > run.progress.chunksExtracted
  ) {
    return {
      kind: "paused",
      chunksExtracted: run.progress.chunksExtracted,
      chunksTotal: run.progress.chunksTotal,
      starting,
    };
  }

  if (!hasGraph) {
    return { kind: "empty", starting, progressLoading };
  }

  return {
    kind: "extracted",
    starting,
    lastSuccess: run?.status === "succeeded" ? run.summary : null,
  };
}
