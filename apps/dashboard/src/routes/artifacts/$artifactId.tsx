import { createFileRoute, redirect } from "@tanstack/react-router";
import { resolveLegacyWorkspaceId } from "~/lib/resolve-active-workspace";

/**
 * Legacy detail URL — typed redirect into the workspace-scoped artifact page.
 */
export const Route = createFileRoute("/artifacts/$artifactId")({
  beforeLoad: async ({ params }) => {
    const workspaceId = await resolveLegacyWorkspaceId();
    throw redirect({
      to: "/w/$workspaceId/artifacts/$artifactId",
      params: { workspaceId, artifactId: params.artifactId },
    });
  },
});
