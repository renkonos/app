import { DEFAULT_WORKSPACE_ID, WorkspaceIdSchema } from "@renkonos/core";
import { getPersistedWorkspaceForLoader } from "~/lib/workspace-persistence";

export type ResolveActiveWorkspaceInput = {
  /** @deprecated Only the legacy (pre-path-param) root route still passes this; drops out with it in a later step. */
  searchWorkspace?: string;
  cookieWorkspace?: string | null;
  settingsDefaultWorkspaceId?: string;
};

export function resolveActiveWorkspaceId(
  input: ResolveActiveWorkspaceInput,
): string {
  for (const candidate of [
    input.searchWorkspace,
    input.cookieWorkspace,
    input.settingsDefaultWorkspaceId,
    DEFAULT_WORKSPACE_ID,
  ]) {
    if (candidate && WorkspaceIdSchema.safeParse(candidate).success) {
      return candidate;
    }
  }
  return DEFAULT_WORKSPACE_ID;
}

/**
 * Workspace id is now a path param everywhere — this is only for routes
 * with no `workspaceId` param of their own: the un-namespaced legacy
 * redirect shims, and the `/w/$workspaceId` layout's own fallback when a
 * URL carries an unknown/invalid id.
 */
export const resolveLegacyWorkspaceId = async (): Promise<string> =>
  resolveActiveWorkspaceId({
    cookieWorkspace: await getPersistedWorkspaceForLoader(),
  });
