import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  GraphIcon,
} from "@renkonos/ui";
import { ArtifactGraphPanelBody } from "./artifact-graph-panel-body";
import { useArtifactGraphPanel } from "./use-artifact-graph-panel";

type ArtifactGraphPanelProps = {
  workspaceId: string;
  artifactId: string;
};

export function ArtifactGraphPanel({
  workspaceId,
  artifactId,
}: ArtifactGraphPanelProps) {
  const panel = useArtifactGraphPanel(workspaceId, artifactId);

  return (
    <Card className="@container/graph transition-colors duration-200">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <GraphIcon className="size-5" aria-hidden />
          Knowledge graph
        </CardTitle>
        <CardDescription>
          Entity and relation extraction from this artifact's chunks.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ArtifactGraphPanelBody panel={panel} />
      </CardContent>
    </Card>
  );
}
