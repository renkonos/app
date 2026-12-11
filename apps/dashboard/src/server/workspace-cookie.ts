import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { authMiddleware } from "~/server/middleware/session";

/** Shared with `~/lib/workspace-persistence`, the client-side cookie store. */
export const WORKSPACE_COOKIE_NAME = "renkonos_dashboard_workspace";

/**
 * Reads the persisted-workspace cookie off the incoming request. Called
 * directly (no RPC hop) when invoked on the server, e.g. from a route
 * `beforeLoad` during SSR, where `document.cookie` doesn't exist yet.
 */
export const readWorkspaceCookieServer = createServerFn({
  method: "GET",
})
  .middleware([authMiddleware])
  .handler(async () => getCookie(WORKSPACE_COOKIE_NAME) ?? null);
