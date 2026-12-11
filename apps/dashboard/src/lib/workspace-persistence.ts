import { readCookie, writeCookie } from "~/lib/cookies";
import {
  readWorkspaceCookieServer,
  WORKSPACE_COOKIE_NAME,
} from "~/server/workspace-cookie";

const WORKSPACE_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

/**
 * Isomorphic read for the root route's `beforeLoad`: synchronous from
 * `document.cookie` on the client, or the incoming request's cookie header
 * during SSR (where `document` doesn't exist yet) — otherwise the very
 * first server render always falls back to the default workspace and
 * every SSR-loaded, workspace-scoped list (chat history, artifacts, ...)
 * starts out showing the wrong workspace's data until something calls
 * `router.invalidate()`.
 */
export async function getPersistedWorkspaceForLoader(): Promise<string | null> {
  const workspace =
    typeof document !== "undefined"
      ? readCookie(WORKSPACE_COOKIE_NAME)
      : await readWorkspaceCookieServer();
  return workspace ? decodeURIComponent(workspace) : null;
}

export function setPersistedWorkspace(workspaceId: string): void {
  writeCookie(
    WORKSPACE_COOKIE_NAME,
    encodeURIComponent(workspaceId),
    WORKSPACE_COOKIE_MAX_AGE,
  );
}
