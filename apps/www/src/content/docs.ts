/** Each page has a card drawing in `components/docs-figure.tsx`. */
export type DocSlug =
  | "install"
  | "mcp-integration"
  | "extending"
  | "agent-models"
  | "ingestion-worker"
  | "binary-distributables"
  | "railway-patterns";

export type DocEntryMeta = {
  /** Astro content collection id (lowercase path without extension). */
  id: string;
  /** Public URL slug under `/docs/`. */
  slug: DocSlug;
  /** Sidebar & page label. */
  title: string;
  /** Short one-liner shown on the `/docs` index. */
  summary: string;
  /** Relative path under `docs/` in `renkonos/app` for GitHub edit links. */
  sourcePath: string;
  group: "Guides" | "Architecture" | "Contributing";
};

export const DOC_GROUPS: readonly DocEntryMeta["group"][] = [
  "Guides",
  "Architecture",
  "Contributing",
];

export const DOC_MANIFEST: readonly DocEntryMeta[] = [
  {
    id: "install",
    slug: "install",
    title: "Installation",
    summary: "Run RenkonOS with Docker Compose, health checks, and env vars.",
    sourcePath: "INSTALL.md",
    group: "Guides",
  },
  {
    id: "mcp_integration",
    slug: "mcp-integration",
    title: "MCP integration",
    summary:
      "Connect Claude Code, Codex, Claude Desktop, and any HTTP or stdio client.",
    sourcePath: "MCP_INTEGRATION.md",
    group: "Guides",
  },
  {
    id: "extending",
    slug: "extending",
    title: "Extending RenkonOS",
    summary:
      "Add an inference provider, content extractor, search backend, or tool.",
    sourcePath: "EXTENDING.md",
    group: "Guides",
  },
  {
    id: "agent_models",
    slug: "agent-models",
    title: "Agent models",
    summary: "Configure local Ollama models, OpenRouter, and context budgets.",
    sourcePath: "AGENT_MODELS.md",
    group: "Guides",
  },
  {
    id: "ingestion_worker",
    slug: "ingestion-worker",
    title: "Ingestion worker",
    summary: "Durable job queue, retries, and running the background worker.",
    sourcePath: "INGESTION_WORKER.md",
    group: "Architecture",
  },
  {
    id: "binary_distributables",
    slug: "binary-distributables",
    title: "Standalone binaries",
    summary: "Prebuilt binaries for MCP server, worker, and web extractor.",
    sourcePath: "BINARY_DISTRIBUTABLES.md",
    group: "Architecture",
  },
  {
    id: "railway_patterns",
    slug: "railway-patterns",
    title: "Error handling in the code",
    summary:
      "How the code returns errors as values: Result, Maybe, and matching.",
    sourcePath: "RAILWAY_PATTERNS.md",
    group: "Contributing",
  },
];

export const docsByGroup = () =>
  DOC_GROUPS.map((group) => ({
    group,
    items: DOC_MANIFEST.filter((item) => item.group === group),
  }));
