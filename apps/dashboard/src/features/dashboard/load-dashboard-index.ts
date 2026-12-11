import {
  getWorkspaceDrift,
  getWorkspaceShape,
  getWorkspaceStats,
} from "~/server/services";

/**
 * Server-fns the dashboard index loader needs. Bundled into a single
 * deps shape so tests can pass stubs without touching the module
 * cache. Mirrors the `RouteServices` pattern used by
 * `~/server/agent/services`.
 */
export type DashboardIndexDeps = {
  getWorkspaceStats: typeof getWorkspaceStats;
  getWorkspaceDrift: typeof getWorkspaceDrift;
  getWorkspaceShape: typeof getWorkspaceShape;
};

export const defaultDashboardIndexDeps: DashboardIndexDeps = {
  getWorkspaceStats,
  getWorkspaceDrift,
  getWorkspaceShape,
};

/** Items shown in the activity feed per collection. */
const ACTIVITY_LIMIT = 8;

/**
 * Pure loader body, parameterized over its server-fn dependencies.
 * The unit-testable surface — tests call this directly with a fake
 * `DashboardIndexDeps`. The active workspace is resolved once by the
 * root route's `beforeLoad` and passed in via route context.
 *
 * Recent entities/relations come from the workspace-drift query (the
 * same path the `workspace_drift` tool uses) with `since` omitted, so
 * the feed and the tool can't diverge.
 */
export async function loadDashboardIndexWithDeps(
  deps: DashboardIndexDeps,
  workspaceId: string,
) {
  const [stats, drift, shape] = await Promise.all([
    deps.getWorkspaceStats({ data: { workspaceId } }),
    deps.getWorkspaceDrift({ data: { workspaceId, limit: ACTIVITY_LIMIT } }),
    deps.getWorkspaceShape({ data: { workspaceId } }),
  ]);

  return {
    stats,
    shape,
    recentEntities: drift.entities.items,
    recentRelations: drift.relations.items,
  };
}

export type DashboardIndexData = Awaited<
  ReturnType<typeof loadDashboardIndexWithDeps>
>;
