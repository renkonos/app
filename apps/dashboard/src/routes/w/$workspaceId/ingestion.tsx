import { createFileRoute, useParams } from "@tanstack/react-router";
import { parseWebIngestionSearch } from "~/features/web-ingestion/search-params";
import { WebIngestionPage } from "~/features/web-ingestion/web-ingestion-page";

export const Route = createFileRoute("/w/$workspaceId/ingestion")({
  validateSearch: parseWebIngestionSearch,
  component: IngestionRoute,
});

function IngestionRoute() {
  const search = Route.useSearch();
  const { workspaceId } = useParams({ from: Route.id });
  return <WebIngestionPage workspaceId={workspaceId} search={search} />;
}
