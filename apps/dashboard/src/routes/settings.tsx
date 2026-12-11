import { createFileRoute, redirect } from "@tanstack/react-router";
import { resolveLegacyWorkspaceId } from "~/lib/resolve-active-workspace";

export const Route = createFileRoute("/settings")({
  beforeLoad: async () => {
    const workspaceId = await resolveLegacyWorkspaceId();
    throw redirect({ to: "/w/$workspaceId/settings", params: { workspaceId } });
  },
});
