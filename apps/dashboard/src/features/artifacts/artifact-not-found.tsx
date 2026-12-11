import { IdChip } from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { useAppState } from "~/providers/app-state";

type ArtifactNotFoundProps = {
  artifactId: string;
};

export const ArtifactNotFound = ({ artifactId }: ArtifactNotFoundProps) => {
  const { workspaceId } = useAppState();
  return (
    <div className="space-y-8">
      <section aria-labelledby="artifact-heading">
        <h1 id="artifact-heading" className="text-3xl font-bold tracking-tight">
          Artifact not found
        </h1>
        <p className="mt-1 text-muted-foreground">
          No artifact with id <IdChip>{artifactId}</IdChip> in this workspace,
          or it was removed.
        </p>
      </section>
      <Link
        to="/w/$workspaceId/artifacts"
        params={{ workspaceId }}
        search={(prev) => prev}
        className="text-sm text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 rounded"
      >
        ← Back to artifacts
      </Link>
    </div>
  );
};
