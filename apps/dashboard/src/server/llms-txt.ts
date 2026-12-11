import {
  MCP_ONLY,
  sharedTools,
  TOOL_NAMES,
  type ToolName,
} from "@renkonos/agent-tools";
import { z } from "zod";

/**
 * Generators for /llms.txt and /llms-full.txt — the integration docs an
 * agent fetches when wiring RenkonOS up as an MCP server (issue #205:
 * agents had to discover the tool surface by trial and error).
 *
 * Derived from the shared tool registry so they can never drift from the
 * actual tool surface: names, descriptions, and input schemas all come
 * from `sharedTools`.
 */

type ToolGroup = "Search & Read" | "Ingest" | "Curate" | "Manage";

const GROUP_ORDER: ToolGroup[] = [
  "Search & Read",
  "Ingest",
  "Curate",
  "Manage",
];

/** Every shared tool must be assigned a group — enforced by the Record key. */
const TOOL_GROUPS: Record<ToolName, ToolGroup> = {
  artifact_search: "Search & Read",
  artifact_list: "Search & Read",
  artifact_aggregate: "Search & Read",
  artifact_window: "Search & Read",
  artifact_get: "Search & Read",
  artifact_get_chunks: "Search & Read",
  graph_search: "Search & Read",
  graph_get_neighborhood: "Search & Read",
  graph_get_evidence: "Search & Read",
  memory_describe: "Search & Read",
  memory_search: "Search & Read",
  memory_query: "Search & Read",
  workspace_drift: "Search & Read",
  web_search: "Search & Read",
  web_fetch: "Search & Read",
  browser_run: "Search & Read",
  eval_list_runs: "Search & Read",
  eval_get_run: "Search & Read",
  eval_compare_runs: "Search & Read",
  memory_remember: "Ingest",
  artifact_ingest: "Ingest",
  artifact_ingest_web: "Ingest",
  artifact_ingest_repo: "Ingest",
  artifact_ingest_git_repo: "Ingest",
  artifact_upsert: "Ingest",
  artifact_extract_graph: "Ingest",
  extract: "Ingest",
  graph_add_observations: "Curate",
  graph_update_relation: "Curate",
  graph_merge_entities: "Curate",
  graph_suggest_merges: "Curate",
  graph_feedback: "Curate",
  artifact_update: "Curate",
  artifact_patch: "Curate",
  artifact_forget: "Curate",
  graph_forget_entity: "Curate",
  graph_forget_relation: "Curate",
  workspace_list: "Manage",
  workspace_create: "Manage",
  workspace_update: "Manage",
  workspace_forget: "Manage",
};

export type McpEndpointInfo = {
  /** Hostname the dashboard was reached on — best guess for the MCP host. */
  host: string;
  mcpPort: number;
};

const endpointUrl = ({ host, mcpPort }: McpEndpointInfo) =>
  `http://${host}:${mcpPort}/mcp`;

const CONNECT_LINES = (info: McpEndpointInfo) =>
  [
    `MCP endpoint (streamable HTTP): ${endpointUrl(info)}`,
    `Authentication: pass the workspace API key as an "X-API-Key" header.`,
    `Claude Code: claude mcp add --transport http renkonos ${endpointUrl(info)} --header "X-API-Key: <key>"`,
  ].join("\n");

const firstSentence = (text: string) => {
  const dot = text.indexOf(". ");
  return dot === -1 ? text : text.slice(0, dot + 1);
};

const byGroup = (group: ToolGroup) =>
  TOOL_NAMES.filter((name) => TOOL_GROUPS[name] === group);

/** Short index: what RenkonOS is, how to connect, one line per tool. */
export function renderLlmsTxt(info: McpEndpointInfo): string {
  const sections = GROUP_ORDER.map((group) => {
    const lines = byGroup(group).map(
      (name) => `- ${name}: ${firstSentence(sharedTools[name].description)}`,
    );
    return `## ${group}\n\n${lines.join("\n")}`;
  });
  return [
    "# RenkonOS",
    "",
    "> Local-first memory engine: ingest artifacts (text, web pages, repos), " +
      "search them with hybrid semantic/lexical/graph retrieval, and query a " +
      "temporal knowledge graph extracted from them. Exposed to agents as an " +
      "MCP server.",
    "",
    CONNECT_LINES(info),
    "",
    "Full tool reference with input schemas: /llms-full.txt",
    "",
    ...sections,
    "",
  ].join("\n");
}

type JsonSchemaProperty = {
  type?: string | string[];
  description?: string;
  default?: unknown;
  enum?: unknown[];
};

type JsonSchemaObject = {
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
};

const renderParam = (
  name: string,
  prop: JsonSchemaProperty,
  required: boolean,
): string => {
  const type = prop.enum
    ? prop.enum.map((v) => JSON.stringify(v)).join(" | ")
    : Array.isArray(prop.type)
      ? prop.type.join(" | ")
      : (prop.type ?? "unknown");
  // A defaulted param is "required" in the emitted JSON schema (the default
  // fills it), but callers may omit it — document it as optional.
  const flags = [
    required && prop.default === undefined ? "required" : "optional",
    ...(prop.default !== undefined
      ? [`default ${JSON.stringify(prop.default)}`]
      : []),
  ].join(", ");
  const description = prop.description ? ` — ${prop.description}` : "";
  return `  - ${name} (${type}; ${flags})${description}`;
};

const renderToolEntry = (name: ToolName): string => {
  const tool = sharedTools[name];
  const schema = z.toJSONSchema(tool.input) as JsonSchemaObject;
  const required = new Set(schema.required ?? []);
  const properties = Object.entries(schema.properties ?? {});
  const params =
    properties.length === 0
      ? ["  (no parameters)"]
      : properties.map(([key, prop]) =>
          renderParam(key, prop, required.has(key)),
        );
  const mutates = tool.mutating ? " (mutating — may require approval)" : "";
  return [`### ${name}${mutates}`, "", tool.description, "", ...params].join(
    "\n",
  );
};

/** Full reference: every tool with its complete input schema. */
export function renderLlmsFullTxt(info: McpEndpointInfo): string {
  const sections = GROUP_ORDER.map((group) => {
    const entries = byGroup(group).map(renderToolEntry);
    return [`## ${group}`, "", entries.join("\n\n")].join("\n");
  });
  return [
    "# RenkonOS MCP tool reference",
    "",
    CONNECT_LINES(info),
    "",
    `Diagnostic-only MCP tools not listed here: ${MCP_ONLY.join(", ")}.`,
    "",
    ...sections,
    "",
  ].join("\n");
}
