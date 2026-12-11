import { match } from "@onrails/pattern";
import { Alert, AlertDescription, AlertTitle, Button } from "@renkonos/ui";
import { AlertCircle, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { ExtractionProgressBar } from "~/components/extraction-progress-bar";
import { formatBytes } from "~/lib/format-bytes";
import { formatDuration } from "~/lib/format-duration";
import type { ArtifactGraphPanelMode } from "./artifact-graph-panel-mode";
import {
  ArtifactGraphActionRow,
  ArtifactGraphCanceledRow,
  ArtifactGraphStat,
  ArtifactGraphSuccessRow,
} from "./artifact-graph-panel-rows";
import type { ArtifactGraphPanelState } from "./use-artifact-graph-panel";

type ArtifactGraphPanelBodyProps = {
  panel: ArtifactGraphPanelState;
};

type ArtifactGraphRunStatusProps = {
  mode: ArtifactGraphPanelMode;
};

/** Mode-specific status row above the actions: live progress while
 * running, the paused summary, or the last run's success summary. */
const ArtifactGraphRunStatus = ({ mode }: ArtifactGraphRunStatusProps) =>
  match(mode)
    .returnType<ReactNode>()
    .with({ kind: "running" }, (m) => (
      <ExtractionProgressBar
        startedAtMs={m.startedAtMs}
        chunksTotal={m.progress.chunksTotal}
        chunksExtracted={m.progress.chunksExtracted}
        chunksFailed={m.progress.chunksExtractionFailed}
        canceling={m.canceling}
      />
    ))
    .with({ kind: "paused" }, (m) => (
      <ArtifactGraphCanceledRow
        chunksExtracted={m.chunksExtracted}
        chunksTotal={m.chunksTotal}
      />
    ))
    .with({ kind: "empty" }, () => null)
    .with({ kind: "extracted" }, (m) =>
      m.lastSuccess ? (
        <ArtifactGraphSuccessRow
          chunksExtracted={m.lastSuccess.chunksExtracted}
          chunksSkipped={m.lastSuccess.chunksSkipped}
          durationMs={m.lastSuccess.durationMs}
        />
      ) : null,
    )
    .exhaustive();

export function ArtifactGraphPanelBody({ panel }: ArtifactGraphPanelBodyProps) {
  const { mode } = panel;

  return (
    <>
      {panel.statsLoading && (
        <div className="text-sm text-muted-foreground italic">
          Loading stats…
        </div>
      )}

      {panel.stats && (
        <div className="grid grid-cols-2 gap-3 @sm/graph:grid-cols-3 @2xl/graph:grid-cols-6">
          <ArtifactGraphStat label="Chunks" value={panel.stats.chunkCount} />
          <ArtifactGraphStat
            label="Embeddings"
            value={panel.stats.embeddingCount}
          />
          <ArtifactGraphStat label="Entities" value={panel.stats.entityCount} />
          <ArtifactGraphStat
            label="Relations"
            value={panel.stats.relationCount}
          />
          {panel.stats.storageBytes > 0 ? (
            <ArtifactGraphStat
              label="Storage"
              value={formatBytes(panel.stats.storageBytes)}
            />
          ) : null}
          {panel.stats.lastIngestionDurationMs != null ? (
            <ArtifactGraphStat
              label="Last ingest"
              value={formatDuration(panel.stats.lastIngestionDurationMs)}
            />
          ) : null}
        </div>
      )}

      <ArtifactGraphRunStatus mode={mode} />

      {panel.errorMessage && mode.kind !== "running" && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" />
          <AlertTitle>Extraction failed</AlertTitle>
          <AlertDescription className="space-y-2">
            <p className="font-mono text-xs break-all">{panel.errorMessage}</p>
            <Button size="sm" variant="outline" onClick={panel.dismissError}>
              <RotateCcw className="mr-2 size-3.5" />
              Dismiss
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <ArtifactGraphActionRow
        mode={mode}
        onExtract={panel.extract}
        onForce={panel.forceExtract}
        onCancel={panel.cancel}
      />
    </>
  );
}
