import { createFileRoute, redirect } from "@tanstack/react-router";
import { parseWebIngestionSearch } from "~/features/web-ingestion/search-params";
import { resolveLegacyWorkspaceId } from "~/lib/resolve-active-workspace";

export const Route = createFileRoute("/ingestion")({
  validateSearch: parseWebIngestionSearch,
  beforeLoad: async ({ search }) => {
    const workspaceId = await resolveLegacyWorkspaceId();
    throw redirect({
      to: "/w/$workspaceId/ingestion",
      params: { workspaceId },
      search,
    });
  },
});
