import { createFileRoute } from "@tanstack/react-router";
import { PodcastPage } from "~/features/podcast/podcast-page";
import { getPodcastCapabilityStatus } from "~/server/services";

export const Route = createFileRoute("/w/$workspaceId/podcast")({
  loader: async () => {
    const capability = await getPodcastCapabilityStatus();
    return { capability };
  },
  component: PodcastRoute,
});

function PodcastRoute() {
  const { capability } = Route.useLoaderData();
  const { workspaceId } = Route.useParams();

  return <PodcastPage workspaceId={workspaceId} capability={capability} />;
}
