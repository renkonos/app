import { WorkspaceIdSchema } from "@renkonos/core";
import {
  createFileRoute,
  Outlet,
  redirect,
  useMatch,
} from "@tanstack/react-router";
import { Shell } from "~/layout/shell";
import { resolveLegacyWorkspaceId } from "~/lib/resolve-active-workspace";
import { setPersistedWorkspace } from "~/lib/workspace-persistence";
import { fetchServerList } from "~/server/response";
import { listWorkspaces } from "~/server/services";

/**
 * Owns the `workspaceId` path param for every workspace-scoped page. The
 * param IS the active workspace — there's no search/cookie resolution
 * here, so SSR and client always agree on which workspace is active.
 * Unknown/invalid ids (deleted workspace, tampered URL) redirect to a
 * resolved fallback instead of rendering a dead workspace.
 *
 * Also owns the app chrome (`Shell`) so leaf routes/features stay page-
 * body only. Chat opts into `fullBleed` via route match.
 */
export const Route = createFileRoute("/w/$workspaceId")({
  beforeLoad: async ({ params }) => {
    const shapeValid = WorkspaceIdSchema.safeParse(params.workspaceId).success;
    const workspaces = shapeValid
      ? await fetchServerList(() => listWorkspaces())
      : [];
    const known = workspaces.some((w) => w.id === params.workspaceId);
    if (!known) {
      const fallbackId = await resolveLegacyWorkspaceId();
      if (fallbackId !== params.workspaceId) {
        throw redirect({
          to: "/w/$workspaceId",
          params: { workspaceId: fallbackId },
        });
      }
    }
    setPersistedWorkspace(params.workspaceId);
    return { workspaceId: params.workspaceId };
  },
  component: WorkspaceLayout,
});

function WorkspaceLayout() {
  const chatMatch = useMatch({
    from: "/w/$workspaceId/chat",
    shouldThrow: false,
  });
  const graphMatch = useMatch({
    from: "/w/$workspaceId/graph",
    shouldThrow: false,
  });
  return (
    <Shell fullBleed={chatMatch != null || graphMatch != null}>
      <Outlet />
    </Shell>
  );
}
