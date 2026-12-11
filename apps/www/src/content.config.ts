import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";

/**
 * Curated public documentation loaded directly from the repo's `docs/` folder
 * so www never drifts from the source markdown. Internal docs (`plans/`,
 * `research/`, `WORKSPACE_ISOLATION.md`, `SELF_HOSTED_RUNNER.md`) are excluded.
 */
const docs = defineCollection({
  loader: glob({
    base: "../../docs",
    pattern: [
      "INSTALL.md",
      "MCP_INTEGRATION.md",
      "EXTENDING.md",
      "AGENT_MODELS.md",
      "INGESTION_WORKER.md",
      "BINARY_DISTRIBUTABLES.md",
      "RAILWAY_PATTERNS.md",
      "adr/*.md",
    ],
  }),
});

export const collections = { docs };
