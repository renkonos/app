import { createFileRoute, redirect } from "@tanstack/react-router";
import { parseGraphSearchParams } from "~/features/graph/graph-search-params";
import { resolveLegacyWorkspaceId } from "~/lib/resolve-active-workspace";

export const Route = createFileRoute("/graph")({
  validateSearch: parseGraphSearchParams,
  beforeLoad: async ({ search }) => {
    const workspaceId = await resolveLegacyWorkspaceId();
    throw redirect({
      to: "/w/$workspaceId/graph",
      params: { workspaceId },
      search,
    });
  },
});
