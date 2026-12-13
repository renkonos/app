/** How each MCP client registers RenkonOS; shared by the landing page and llms.txt. */
import type { AgentLogoId } from "../components/agent-logos";

export type ClientConfig = {
  id: string;
  label: string;
  logo: AgentLogoId;
  /** Who the transcript is attributed to. */
  agent: string;
  file: string;
  snippet: string;
  /** Values the reader has to swap for their own. */
  placeholders: readonly string[];
};

/** The Compose stack's MCP server (Streamable HTTP). */
export const MCP_URL = "http://localhost:4861/mcp";
export const API_KEY = "<RENKONOS_API_KEY>";
export const WORKSPACE_ID = "<WORKSPACE_ID>";
/** GUI clients do not inherit the shell PATH, so give the full bin path. */
export const USER = "<you>";
/** Used when a client sends no X-Workspace-Id; seeded on first migration. */
export const DEFAULT_WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";

const urlJson = (urlKey: string, type = "") => `{
  "mcpServers": {
    "renkonos": {${type}
      "${urlKey}": "${MCP_URL}",
      "headers": { "X-API-Key": "${API_KEY}" }
    }
  }
}`;

const grokToml = `[mcp_servers.renkonos]
url = "${MCP_URL}"
headers = { "X-API-Key" = "${API_KEY}" }`;

const codexToml = `[mcp_servers.renkonos]
url = "${MCP_URL}"
http_headers = { "X-API-Key" = "${API_KEY}" }`;

/** Claude Desktop's config only launches local commands, so bridge to HTTP. */
const claudeDesktopJson = `{
  "mcpServers": {
    "renkonos": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "${MCP_URL}", "--header", "X-API-Key:\${RENKONOS_API_KEY}"],
      "env": { "RENKONOS_API_KEY": "${API_KEY}" }
    }
  }
}`;

export const CLIENT_CONFIGS: readonly ClientConfig[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    logo: "claude-code",
    agent: "Claude Code",
    file: ".mcp.json",
    snippet: urlJson("url", `\n      "type": "http",`),
    placeholders: [API_KEY],
  },
  {
    id: "grok-build",
    label: "Grok Build",
    logo: "grok-build",
    agent: "Grok Build",
    file: "~/.grok/config.toml",
    snippet: grokToml,
    placeholders: [API_KEY],
  },
  {
    id: "codex",
    label: "Codex",
    logo: "codex",
    agent: "Codex",
    file: "~/.codex/config.toml",
    snippet: codexToml,
    placeholders: [API_KEY],
  },
  {
    id: "claude-desktop",
    label: "Claude Desktop",
    logo: "claude",
    agent: "Claude",
    file: "claude_desktop_config.json",
    snippet: claudeDesktopJson,
    placeholders: [API_KEY],
  },
  {
    id: "antigravity-cli",
    label: "Antigravity CLI",
    logo: "antigravity",
    agent: "Antigravity",
    file: "~/.gemini/config/mcp_config.json",
    snippet: urlJson("serverUrl"),
    placeholders: [API_KEY],
  },
  {
    id: "http",
    label: "HTTP",
    logo: "mcp",
    agent: "your agent",
    file: "any client · Streamable HTTP",
    snippet: `{
  "mcpServers": {
    "renkonos": {
      "url": "${MCP_URL}",
      "headers": {
        "X-API-Key": "${API_KEY}",
        "X-Workspace-Id": "${WORKSPACE_ID}"
      }
    }
  }
}`,
    placeholders: [API_KEY, WORKSPACE_ID],
  },
  {
    id: "stdio",
    label: "stdio",
    logo: "mcp",
    agent: "your agent",
    file: "any client · stdio, source install",
    snippet: `{
  "mcpServers": {
    "renkonos": {
      "command": "/Users/${USER}/.bun/bin/renkonos",
      "args": ["mcp"]
    }
  }
}`,
    placeholders: [USER],
  },
];
