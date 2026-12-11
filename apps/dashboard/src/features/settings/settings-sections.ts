/**
 * Canonical settings page order. Nav scroll-spy and the route section list
 * both read from here so they cannot drift.
 */
export const SETTINGS_SECTIONS = [
  { id: "appearance", label: "Appearance" },
  { id: "workspaces", label: "Workspaces" },
  { id: "audio", label: "Audio" },
  { id: "voice", label: "Voice" },
  { id: "accounts", label: "Accounts", adminOnly: true },
  { id: "infrastructure", label: "Infrastructure" },
  { id: "https", label: "LAN HTTPS" },
  { id: "sidecars", label: "Sidecars" },
  { id: "providers", label: "Providers" },
  { id: "routing", label: "Model Routing" },
  { id: "agent-tools", label: "Agent Tools" },
  { id: "mcp", label: "MCP Access" },
  { id: "api-keys", label: "API Keys" },
  { id: "mcp-clients", label: "MCP Servers" },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];
