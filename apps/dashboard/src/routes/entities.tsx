import { createFileRoute, redirect } from "@tanstack/react-router";
import { parseEntitiesSearchParams } from "~/features/entities/types";
import { resolveLegacyWorkspaceId } from "~/lib/resolve-active-workspace";

export const Route = createFileRoute("/entities")({
  validateSearch: parseEntitiesSearchParams,
  beforeLoad: async ({ search }) => {
    const workspaceId = await resolveLegacyWorkspaceId();
    throw redirect({
      to: "/w/$workspaceId/entities",
      params: { workspaceId },
      search,
    });
  },
});
