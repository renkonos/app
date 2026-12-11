export type DocEntryMeta = {
  /** Astro content collection id (lowercase path without extension). */
  id: string;
  /** Public URL slug under `/docs/`. */
  slug: string;
  /** Sidebar & page label. */
  title: string;
  /** Short one-liner shown on the `/docs` index. */
  summary: string;
  /** Relative path under `docs/` in `renkonos/app` for GitHub edit links. */
  sourcePath: string;
  group: "Guides" | "Architecture" | "ADRs";
};

export const DOC_GROUPS: readonly DocEntryMeta["group"][] = [
  "Guides",
  "Architecture",
  "ADRs",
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
    summary: "Connect Claude Code, Cursor, Codex, and stdio or HTTP clients.",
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
    title: "Railway error handling",
    summary: "Result, Maybe, and exhaustive pattern matching conventions.",
    sourcePath: "RAILWAY_PATTERNS.md",
    group: "Architecture",
  },
  {
    id: "adr/0001-workspace-registry",
    slug: "adr/0001-workspace-registry",
    title: "ADR 0001: Workspace registry",
    summary: "UUID workspace ids and foreign-key isolation.",
    sourcePath: "adr/0001-workspace-registry.md",
    group: "ADRs",
  },
  {
    id: "adr/0002-workspace-metadata-and-workspace-id",
    slug: "adr/0002-workspace-metadata-and-workspace-id",
    title: "ADR 0002: Workspace metadata",
    summary: "Workspace metadata columns and workspace_id rename.",
    sourcePath: "adr/0002-workspace-metadata-and-workspace-id.md",
    group: "ADRs",
  },
  {
    id: "adr/0003-content-extractor-ports-and-adapters",
    slug: "adr/0003-content-extractor-ports-and-adapters",
    title: "ADR 0003: Content extractors",
    summary: "Ports-and-adapters seam for PDF, HTML, and text extraction.",
    sourcePath: "adr/0003-content-extractor-ports-and-adapters.md",
    group: "ADRs",
  },
  {
    id: "adr/0004-upload-byte-staging-and-job-kind",
    slug: "adr/0004-upload-byte-staging-and-job-kind",
    title: "ADR 0004: Upload byte staging",
    summary: "Staging uploaded bytes and typed ingestion job kinds.",
    sourcePath: "adr/0004-upload-byte-staging-and-job-kind.md",
    group: "ADRs",
  },
  {
    id: "adr/0005-mcp-tool-approval-via-annotations",
    slug: "adr/0005-mcp-tool-approval-via-annotations",
    title: "ADR 0005: MCP tool approval",
    summary: "Read/write approval hints driven by MCP tool annotations.",
    sourcePath: "adr/0005-mcp-tool-approval-via-annotations.md",
    group: "ADRs",
  },
  {
    id: "adr/0006-canonical-memory-engine",
    slug: "adr/0006-canonical-memory-engine",
    title: "ADR 0006: Canonical memory engine",
    summary: "Stance-aware observations, temporal validity, and evidence.",
    sourcePath: "adr/0006-canonical-memory-engine.md",
    group: "ADRs",
  },
  {
    id: "adr/0007-seams-not-framework",
    slug: "adr/0007-seams-not-framework",
    title: "ADR 0007: Seams, not framework",
    summary: "Why packages stay private and MCP is the plugin surface.",
    sourcePath: "adr/0007-seams-not-framework.md",
    group: "ADRs",
  },
];

export const docsByGroup = () =>
  DOC_GROUPS.map((group) => ({
    group,
    items: DOC_MANIFEST.filter((item) => item.group === group),
  }));
