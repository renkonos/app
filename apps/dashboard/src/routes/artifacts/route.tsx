import { createFileRoute, redirect } from "@tanstack/react-router";
import { resolveLegacyWorkspaceId } from "~/lib/resolve-active-workspace";

/**
 * Legacy `/artifacts` layout. Child routes own the typed redirects so list
 * (`/artifacts/`) and detail (`/artifacts/$artifactId`) keep `to`/`params`
 * type-safety like the other workspace shims.
 */
export const Route = createFileRoute("/artifacts")({
  beforeLoad: async ({ location }) => {
    // Bare `/artifacts` (no trailing slash) has no index match in some
    // navigations — bounce to the workspace list the same way `/` does.
    if (location.pathname === "/artifacts") {
      const workspaceId = await resolveLegacyWorkspaceId();
      throw redirect({
        to: "/w/$workspaceId/artifacts",
        params: { workspaceId },
      });
    }
  },
});
