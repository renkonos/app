import { useQuery } from "@tanstack/react-query";
import { Clock, HardDrive } from "lucide-react";
import { extractionQueryKeys } from "~/hooks/use-artifact-extraction";
import { formatDuration } from "~/lib/format-duration";
import { formatStorageImpactLabel } from "~/lib/ingestion-timing";
import { getArtifactStats } from "~/server/services";

type ArtifactDetailMetaProps = {
  workspaceId: string;
  artifactId: string;
};

export function ArtifactDetailMeta({
  workspaceId,
  artifactId,
}: ArtifactDetailMetaProps) {
  const statsQuery = useQuery({
    queryKey: extractionQueryKeys.artifactStats(workspaceId, artifactId),
    queryFn: () => getArtifactStats({ data: { workspaceId, artifactId } }),
    refetchOnWindowFocus: false,
  });

  if (statsQuery.isLoading) {
    return (
      <p className="text-xs text-muted-foreground italic">Loading footprint…</p>
    );
  }

  const stats = statsQuery.data;
  if (!stats) return null;

  const storageLabel = formatStorageImpactLabel(stats.storageBytes);
  const ingestLabel =
    stats.lastIngestionDurationMs != null
      ? `Ingested in ${formatDuration(stats.lastIngestionDurationMs)}`
      : null;
  if (!storageLabel && !ingestLabel) return null;

  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {storageLabel ? (
        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
          <HardDrive className="size-3.5" aria-hidden />
          {storageLabel}
        </span>
      ) : null}
      {ingestLabel ? (
        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
          <Clock className="size-3.5" aria-hidden />
          {ingestLabel}
        </span>
      ) : null}
    </p>
  );
}
