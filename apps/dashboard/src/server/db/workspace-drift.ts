import { isErr, type WorkspaceDrift } from "@renkonos/core";
import { WorkspaceDriftRepository } from "@renkonos/storage";
import { getDashboardServices } from "~/server/agent/services";

type WorkspaceDriftOptions = { since?: Date; limit?: number };

/**
 * Structural delta of a workspace since a timestamp. Shares the storage
 * drift query with the `workspace_drift` agent tool, so the dashboard
 * activity feed and the tool can't drift apart. `since` defaults to the
 * epoch — i.e. "most recent N of everything" — which is what the home
 * feed wants.
 */
export async function getWorkspaceDrift(
  workspaceId: string,
  options: WorkspaceDriftOptions = {},
): Promise<WorkspaceDrift> {
  await getDashboardServices();
  const driftRepo = new WorkspaceDriftRepository();
  const result = await driftRepo.since(
    workspaceId,
    options.since ?? new Date(0),
    { limit: options.limit },
  );
  if (isErr(result)) throw result.error;
  return result.value;
}
