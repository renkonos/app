import { artifactAggregate } from "./artifact-aggregate";
import { artifactExtractGraph } from "./artifact-extract-graph";
import { artifactForget } from "./artifact-forget";
import { artifactGet } from "./artifact-get";
import { artifactGetChunks } from "./artifact-get-chunks";
import { artifactIngest } from "./artifact-ingest";
import { artifactIngestGitRepo } from "./artifact-ingest-git-repo";
import { artifactIngestRepo } from "./artifact-ingest-repo";
import { artifactIngestWeb } from "./artifact-ingest-web";
import { artifactList } from "./artifact-list";
import { artifactPatch } from "./artifact-patch";
import { artifactSearch } from "./artifact-search";
import { artifactUpdate } from "./artifact-update";
import { artifactUpsert } from "./artifact-upsert";
import { artifactWindow } from "./artifact-window";
import { browserRun } from "./browser-run";
import { evalCompareRuns } from "./eval-compare-runs";
import { evalGetRun } from "./eval-get-run";
import { evalListRuns } from "./eval-list-runs";
import { extract } from "./extract";
import { graphAddObservations } from "./graph-add-observations";
import { graphFeedback } from "./graph-feedback";
import { graphForgetEntity } from "./graph-forget-entity";
import { graphForgetRelation } from "./graph-forget-relation";
import { graphGetEvidence } from "./graph-get-evidence";
import { graphGetNeighborhood } from "./graph-get-neighborhood";
import { graphMergeEntities } from "./graph-merge-entities";
import { graphSearch } from "./graph-search";
import { graphSuggestMerges } from "./graph-suggest-merges";
import { graphUpdateRelation } from "./graph-update-relation";
import { memoryDescribe } from "./memory-describe";
import { memoryQuery } from "./memory-query";
import { memoryRemember } from "./memory-remember";
import { memorySearch } from "./memory-search";
import type { ToolName } from "./tool-name";
import type { SharedTool } from "./types";
import { webFetch } from "./web-fetch";
import { webSearch } from "./web-search";
import { workspaceCreate } from "./workspace-create";
import { workspaceDrift } from "./workspace-drift";
import { workspaceForget } from "./workspace-forget";
import { workspaceList } from "./workspace-list";
import { workspaceUpdate } from "./workspace-update";

export * from "./artifact-aggregate";
export * from "./artifact-extract-graph";
export * from "./artifact-filters";
export * from "./artifact-forget";
export * from "./artifact-get";
export * from "./artifact-get-chunks";
export * from "./artifact-ingest";
export * from "./artifact-ingest-git-repo";
export * from "./artifact-ingest-repo";
export * from "./artifact-ingest-web";
export * from "./artifact-list";
export * from "./artifact-patch";
export * from "./artifact-search";
export * from "./artifact-update";
export * from "./artifact-upsert";
export * from "./artifact-window";
export * from "./browser-run";
export * from "./browser-sandbox";
export * from "./eval-compare-runs";
export * from "./eval-get-run";
export * from "./eval-list-runs";
export * from "./extract";
export * from "./graph-add-observations";
export * from "./graph-feedback";
export * from "./graph-forget-entity";
export * from "./graph-forget-relation";
export * from "./graph-get-evidence";
export * from "./graph-get-neighborhood";
// Sandbox-only (see graph-get-subgraph.ts) — types exported, not registered
// in sharedTools.
export * from "./graph-get-subgraph";
export * from "./graph-merge-entities";
export * from "./graph-search";
export * from "./graph-suggest-merges";
export * from "./graph-update-relation";
export * from "./memory-describe";
export * from "./memory-query";
export * from "./memory-query-sandbox";
export * from "./memory-remember";
export * from "./memory-search";
export * from "./mutation-gate";
export * from "./queued-ingestion";
export * from "./tool-name";
export * from "./types";
export * from "./web-fetch";
export * from "./web-search";
export * from "./workspace-create";
export * from "./workspace-drift";
export * from "./workspace-forget";
export * from "./workspace-list";
export * from "./workspace-update";

/**
 * Canonical registry of every shared RenkonOS capability, keyed by
 * `ToolName`. Adding a new tool to `TOOL_NAMES` without registering it here
 * is a typecheck error, and vice versa — that is the single source of truth
 * adapters (MCP, dashboard agent, etc.) consult to stay in sync.
 */
export const sharedTools: Record<ToolName, SharedTool> = {
  workspace_list: workspaceList,
  workspace_create: workspaceCreate,
  workspace_update: workspaceUpdate,
  workspace_forget: workspaceForget,
  memory_remember: memoryRemember,
  memory_describe: memoryDescribe,
  memory_search: memorySearch,
  memory_query: memoryQuery,
  artifact_ingest: artifactIngest,
  artifact_ingest_web: artifactIngestWeb,
  artifact_ingest_repo: artifactIngestRepo,
  artifact_ingest_git_repo: artifactIngestGitRepo,
  artifact_extract_graph: artifactExtractGraph,
  artifact_search: artifactSearch,
  artifact_list: artifactList,
  artifact_aggregate: artifactAggregate,
  artifact_window: artifactWindow,
  artifact_get: artifactGet,
  artifact_get_chunks: artifactGetChunks,
  artifact_update: artifactUpdate,
  artifact_patch: artifactPatch,
  artifact_upsert: artifactUpsert,
  artifact_forget: artifactForget,
  graph_search: graphSearch,
  graph_get_neighborhood: graphGetNeighborhood,
  graph_get_evidence: graphGetEvidence,
  graph_forget_entity: graphForgetEntity,
  graph_forget_relation: graphForgetRelation,
  graph_add_observations: graphAddObservations,
  graph_update_relation: graphUpdateRelation,
  graph_merge_entities: graphMergeEntities,
  graph_suggest_merges: graphSuggestMerges,
  graph_feedback: graphFeedback,
  workspace_drift: workspaceDrift,
  extract,
  web_search: webSearch,
  web_fetch: webFetch,
  browser_run: browserRun,
  eval_list_runs: evalListRuns,
  eval_get_run: evalGetRun,
  eval_compare_runs: evalCompareRuns,
};
