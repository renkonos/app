import type { ToolName } from "@renkonos/agent-tools";

/**
 * Subset of `ToolName` exposed to the dashboard chat agent.
 *
 * Excluded today:
 * - `graph_merge_entities`, `graph_suggest_merges` — admin-flavored bulk
 *   operations belonging on the entities admin page rather than in the
 *   chat surface (still available via MCP for power users / scripts).
 * - `artifact_list`, `artifact_window` — page/bulk row dumps whose whole
 *   result would land in the chat context. The agent reaches them inside
 *   `memory_query`, which folds the rows before returning; `artifact_aggregate`
 *   is exposed directly because its answer is counts, not rows.
 *
 * `web_search`, `web_fetch`, and `browser_run` are exposed but degrade on their
 * own: with no search credential, no fetcher, or no Chromium they report
 * themselves unavailable rather than failing mid-turn, so the surface doesn't
 * change per deployment.
 *
 * Adding a new entry here automatically wires it through `buildChatTools` —
 * adapter-side parity with the shared registry is enforced by the tools
 * `index.ts` which returns `Record<ChatToolName, Tool>`.
 */
export const CHAT_TOOL_NAMES = [
  "memory_remember",
  "memory_describe",
  "artifact_ingest",
  "artifact_ingest_web",
  "artifact_ingest_repo",
  "artifact_ingest_git_repo",
  "artifact_extract_graph",
  "artifact_search",
  "artifact_get",
  "artifact_aggregate",
  "artifact_update",
  "artifact_patch",
  "artifact_upsert",
  "memory_search",
  "memory_query",
  "graph_search",
  "graph_get_neighborhood",
  "graph_get_evidence",
  "graph_feedback",
  "workspace_drift",
  "web_search",
  "web_fetch",
  "browser_run",
  "eval_list_runs",
  "eval_get_run",
  "eval_compare_runs",
] as const satisfies readonly ToolName[];

export type ChatToolName = (typeof CHAT_TOOL_NAMES)[number];
