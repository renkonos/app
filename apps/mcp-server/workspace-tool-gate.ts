import type { CallToolResult } from "@modelcontextprotocol/server";
import { match } from "@onrails/result";
import { requireWorkspace, type WorkspaceRepository } from "@renkonos/storage";
import { toolError } from "./tool-result.js";

const WORKSPACE_EXEMPT_TOOLS = new Set([
  "workspace_list",
  "workspace_create",
  "workspace_update",
  "health_check",
]);

/**
 * How long a confirmed workspace stays trusted. Short enough that a deleted
 * workspace stops answering quickly, long enough that a burst of tool calls
 * costs one query instead of one per call.
 */
export const WORKSPACE_CACHE_TTL_MS = 30_000;

const verifiedUntil = new Map<string, number>();

/** Exposed so tests can start from a clean cache. */
export const resetWorkspaceGateCache = (): void => {
  verifiedUntil.clear();
};

export async function workspaceToolGate(
  toolName: string,
  workspaceId: string,
  repo: WorkspaceRepository,
): Promise<CallToolResult | null> {
  if (WORKSPACE_EXEMPT_TOOLS.has(toolName)) return null;

  const now = Date.now();
  const cachedUntil = verifiedUntil.get(workspaceId);
  if (cachedUntil !== undefined && cachedUntil > now) return null;

  const check = await requireWorkspace(repo, workspaceId);
  return match(
    check,
    () => {
      verifiedUntil.set(workspaceId, now + WORKSPACE_CACHE_TTL_MS);
      return null;
    },
    (err) => {
      // Only successes are cached: a missing workspace must keep re-checking so
      // that creating it takes effect on the very next call.
      verifiedUntil.delete(workspaceId);
      return toolError(err.message);
    },
  );
}
