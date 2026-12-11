/**
 * /llms.txt and /llms-full.txt (https://llmstxt.org), assembled from the same
 * content the pages render, so what agents read cannot drift from the site.
 */

import { ACCESS_PAGE } from "./access";
import { AGENT_SETUP_PROMPT } from "./agent-setup";
import { SITE_URL } from "./cta";
import { INSTALL_METHODS, type InstallMethod } from "./install";
import {
  DOCUMENT_JOURNEY,
  STACK_FACTS,
  TOOL_COUNT,
  TOOL_GROUPS,
  type ToolGroup,
} from "./landing";
import {
  API_KEY,
  CLIENT_CONFIGS,
  type ClientConfig,
  DEFAULT_WORKSPACE_ID,
} from "./mcp-clients";
import { SERVICES } from "./services";

const SUMMARY =
  "Self-hosted memory for AI agents: a knowledge graph and hybrid search (meaning, keywords and graph connections) on your own Postgres 17 + pgvector, served over MCP. Answers cite the passage they came from.";

const MCP_SPEC = "https://modelcontextprotocol.io";

const link = (path: string): string => new URL(path, SITE_URL).href;

const lines = (...parts: readonly (string | readonly string[])[]): string =>
  `${parts.flat().join("\n")}\n`;

const fence = (lang: string, body: string): readonly string[] => [
  `\`\`\`${lang}`,
  body,
  "```",
];

const KEY_FACTS: readonly string[] = [
  ...STACK_FACTS.map((fact) => `- ${fact.label}: ${fact.body}`),
  `- MCP: ${TOOL_COUNT} tools for memory, documents, the graph, workspaces, web and evals. Each tool's annotations say whether it writes, so hosts can ask before it does.`,
  "- Access: RenkonOS is in private access. It runs from a private container image; request access for a registry token and the Compose files.",
];

export const LLMS_TXT = lines(
  "# RenkonOS",
  "",
  `> ${SUMMARY}`,
  "",
  KEY_FACTS,
  "",
  "## Docs",
  "",
  `- [Request access](${link(ACCESS_PAGE)}): join the waitlist for a registry token and the Compose files`,
  `- [Install](${link("/install")}): run the private image with Docker Compose, plus services and ports`,
  `- [Full context for agents](${link("/llms-full.txt")}): a setup procedure to follow, MCP config for each client, every tool, services and ports`,
  "",
  "## Optional",
  "",
  `- [Model Context Protocol](${MCP_SPEC}): the protocol RenkonOS serves its tools over`,
);

const installSection = (method: InstallMethod): readonly string[] => [
  `### ${method.label}`,
  "",
  method.summary,
  "",
  ...fence("sh", method.command),
  "",
  method.note,
  "",
];

const clientSection = (config: ClientConfig): readonly string[] => [
  `### ${config.label} (\`${config.file}\`)`,
  "",
  ...fence(config.file.endsWith(".toml") ? "toml" : "json", config.snippet),
  "",
];

const toolSection = (group: ToolGroup): readonly string[] => [
  `### ${group.name} (${group.count})`,
  "",
  group.summary,
  "",
  ...group.tools.map((tool) => `- \`${tool}\``),
  "",
];

export const LLMS_FULL_TXT = lines(
  "# RenkonOS",
  "",
  `> ${SUMMARY}`,
  "",
  KEY_FACTS,
  "",
  "## How a document becomes an answer",
  "",
  DOCUMENT_JOURNEY.map(
    (step, i) => `${i + 1}. ${step.name}: ${step.body} (e.g. ${step.sample})`,
  ),
  "",
  "## Set up RenkonOS for a user",
  "",
  "Follow this procedure when a user asks you to install RenkonOS. It needs access they were granted; ask them where it says to.",
  "",
  AGENT_SETUP_PROMPT,
  "",
  "## Install methods",
  "",
  INSTALL_METHODS.flatMap(installSection),
  "## Services and ports",
  "",
  SERVICES.map(
    (service) => `- ${service.name}, ${service.endpoint}: ${service.role}`,
  ),
  "",
  "## Connect an MCP client",
  "",
  `Replace \`${API_KEY}\` with \`RENKONOS_API_KEY\` from the user's \`.env\`. Without an \`X-Workspace-Id\` header, requests use the default workspace \`${DEFAULT_WORKSPACE_ID}\` (seeded on first migration).`,
  "",
  CLIENT_CONFIGS.flatMap(clientSection),
  `## MCP tools (${TOOL_COUNT})`,
  "",
  TOOL_GROUPS.flatMap(toolSection),
);
