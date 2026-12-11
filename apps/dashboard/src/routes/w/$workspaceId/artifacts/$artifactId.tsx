import { createFileRoute, notFound, useParams } from "@tanstack/react-router";
import { ArtifactDetailPage } from "~/features/artifacts/artifact-detail-page";
import { ArtifactNotFound } from "~/features/artifacts/artifact-not-found";
import { getArtifact } from "~/server/services";

export const Route = createFileRoute("/w/$workspaceId/artifacts/$artifactId")({
  loader: async ({ params, context }) => {
    const artifact = await getArtifact({
      data: {
        workspaceId: context.workspaceId,
        artifactId: params.artifactId,
      },
    });
    if (!artifact) throw notFound();
    return artifact;
  },
  component: ArtifactDetailRoute,
  notFoundComponent: ArtifactNotFoundRoute,
});

function ArtifactNotFoundRoute() {
  const { artifactId } = Route.useParams();
  return <ArtifactNotFound artifactId={artifactId} />;
}

function ArtifactDetailRoute() {
  const artifact = Route.useLoaderData();
  const { workspaceId, artifactId } = useParams({ from: Route.id });
  return (
    <ArtifactDetailPage
      workspaceId={workspaceId}
      artifactId={artifactId}
      artifact={artifact}
    />
  );
}
