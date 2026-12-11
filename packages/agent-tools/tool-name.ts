/**
 * Canonical string-literal union of all shared RenkonOS capability names.
 *
 * Both adapters (`apps/mcp-server` and `apps/dashboard/src/server/agent`)
 * import this and key their registries against it, so adding a new shared
 * tool without registering it everywhere is a typecheck error.
 *
 * Tools that legitimately diverge can opt out via the per-adapter lists
 * below.
 */
export const TOOL_NAMES = [
  "workspace_list",
  "workspace_create",
  "workspace_update",
  "workspace_forget",
  "memory_remember",
  "memory_describe",
  "memory_search",
  "memory_query",
  "artifact_ingest",
  "artifact_ingest_web",
  "artifact_ingest_repo",
  "artifact_ingest_git_repo",
  "artifact_extract_graph",
  "artifact_search",
  "artifact_list",
  "artifact_aggregate",
  "artifact_window",
  "artifact_get",
  "artifact_get_chunks",
  "artifact_update",
  "artifact_patch",
  "artifact_upsert",
  "artifact_forget",
  "graph_search",
  "graph_get_neighborhood",
  "graph_get_evidence",
  "graph_forget_entity",
  "graph_forget_relation",
  "graph_add_observations",
  "graph_update_relation",
  "graph_merge_entities",
  "graph_suggest_merges",
  "graph_feedback",
  "workspace_drift",
  "extract",
  "web_search",
  "web_fetch",
  "browser_run",
  "eval_list_runs",
  "eval_get_run",
  "eval_compare_runs",
] as const satisfies readonly string[];

export type ToolName = (typeof TOOL_NAMES)[number];

/**
 * Tools that exist only on the MCP server (never exposed to the chat agent).
 * Currently `health_check`, which is diagnostic-only and stays inline in
 * the MCP adapter.
 */
export const MCP_ONLY = ["health_check"] as const satisfies readonly string[];
export type McpOnlyToolName = (typeof MCP_ONLY)[number];

/**
 * Tools that exist only on the dashboard agent (placeholder; currently empty).
 */
export const DASHBOARD_ONLY = [] as const satisfies readonly string[];
export type DashboardOnlyToolName = (typeof DASHBOARD_ONLY)[number];
