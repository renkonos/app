import type { ResultAsync } from "@onrails/result";
import { readSourceTrust } from "@renkonos/core";
import type { GraphContext, SearchResult } from "@renkonos/search";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const artifactSearchDescription =
  "Search for relevant knowledge using semantic vector similarity. Each hit " +
  "has `occurredAt` (when its content is about, or null) and `createdAt` " +
  "(when it was recorded); when hits disagree, use them to find the newer fact.";

export const artifactSearchInput = z.object({
  query: z.string().describe("Natural language query"),
  limit: z.number().optional().default(5),
  type: z.string().optional().describe("Filter by artifact type"),
  minScore: z
    .number()
    .optional()
    .describe("Distance threshold (lower is better, e.g. 0.5)"),
  asOf: z.iso
    .datetime()
    .optional()
    .describe(
      "As-of timestamp (ISO 8601) for temporal queries: graph relations are " +
        "filtered to those valid at this instant. Omit for current state.",
    ),
  dateFrom: z.iso
    .datetime()
    .optional()
    .describe("Only artifacts created at/after this ISO 8601 instant"),
  dateTo: z.iso
    .datetime()
    .optional()
    .describe("Only artifacts created at/before this ISO 8601 instant"),
  timeField: z
    .enum(["ingested", "occurred"])
    .optional()
    .describe(
      "Which timestamp dateFrom/dateTo bound: 'ingested' (default) is when " +
        "the artifact was recorded, 'occurred' is when its content is about " +
        "— an old document imported today is old under 'occurred'. Unrelated " +
        "to asOf, which is about graph-fact validity.",
    ),
  sourceTrust: z
    .enum(["user", "web", "upload", "agent"])
    .optional()
    .describe("Only artifacts from this provenance class"),
  includeGraph: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "Attach expanded graph context (entities + relations) to the " +
        "response. Off by default — it can add hundreds of tokens per " +
        "search; use graph_get_neighborhood for full detail on demand.",
    ),
});

export type ArtifactSearchInput = z.infer<typeof artifactSearchInput>;

export const artifactSearchOutput = z.object({
  results: z.array(
    z.object({
      artifactId: z.uuid(),
      artifactTitle: z.string(),
      artifactType: z.string(),
      /** When the artifact was recorded. */
      createdAt: z.string(),
      /** When its content is about; null when ingest found no date for it. */
      occurredAt: z.string().nullable(),
      chunkId: z.uuid(),
      chunkIndex: z.number().int().nonnegative(),
      content: z.string(),
      /** null when the hit has no vector distance (lexical/graph-only match). */
      distance: z.number().nullable(),
      /** Provenance label: user | web | upload | agent. */
      sourceTrust: z.enum(["user", "web", "upload", "agent"]),
      /** Per-branch contributions, so callers can see why a hit ranked. */
      lexicalScore: z.number().optional(),
      graphScore: z.number().optional(),
    }),
  ),
  /**
   * Structured graph context the query expanded into: entities reached by
   * walking relations out from the query-matched seeds, plus the relations
   * among them. Present only when the graph branch contributed. The agent
   * can reason over these facts directly ("Alan —WORKS_ON→ ProjectX")
   * instead of inferring them from chunk text.
   */
  graphContext: z
    .object({
      entities: z.array(
        z.object({
          id: z.uuid(),
          name: z.string(),
          type: z.string(),
        }),
      ),
      relations: z.array(
        z.object({
          relationId: z.uuid(),
          fromId: z.uuid(),
          toId: z.uuid(),
          type: z.string(),
          /** Edge strength; with confidence, ranks which relations survive the context cap. */
          weight: z.number(),
          /** Extraction confidence in [0, 1]. */
          confidence: z.number(),
          /** Validity window; null = unbounded. Surfaced for temporal queries. */
          validFrom: z.string().nullable(),
          validTo: z.string().nullable(),
        }),
      ),
    })
    .optional(),
});

export type ArtifactSearchOutput = z.infer<typeof artifactSearchOutput>;
export type ArtifactSearchHit = ArtifactSearchOutput["results"][number];

export const toHit = (r: SearchResult): ArtifactSearchHit => ({
  artifactId: r.artifact.id,
  artifactTitle: r.artifact.title,
  artifactType: r.artifact.type,
  createdAt: r.artifact.createdAt.toISOString(),
  occurredAt: r.artifact.occurredAt?.toISOString() ?? null,
  chunkId: r.chunk.id,
  chunkIndex: r.chunk.index,
  content: r.chunk.content,
  // search-service uses +Infinity as a "no vector distance" sentinel for
  // lexical/graph-only hits; Infinity isn't valid JSON, and this crosses
  // into a tool result, so normalize it to null here.
  distance: Number.isFinite(r.distance) ? r.distance : null,
  sourceTrust: readSourceTrust(r.artifact.metadata, r.artifact.type),
  lexicalScore: r.lexicalScore,
  graphScore: r.graphScore,
});

export const toGraphContext = (
  graphContext: GraphContext,
): NonNullable<ArtifactSearchOutput["graphContext"]> => ({
  entities: graphContext.entities.map((e) => ({
    id: e.id,
    name: e.name,
    type: e.type,
  })),
  relations: graphContext.relations.map((rel) => ({
    relationId: rel.id,
    fromId: rel.fromId,
    toId: rel.toId,
    type: rel.type,
    weight: rel.weight,
    confidence: rel.confidence,
    validFrom: rel.validFrom,
    validTo: rel.validTo,
  })),
});

export const executeArtifactSearch = (
  args: ArtifactSearchInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactSearchOutput, Error> => {
  const options = {
    limit: args.limit,
    type: args.type,
    minScore: args.minScore,
    asOf: args.asOf,
    dateFrom: args.dateFrom,
    dateTo: args.dateTo,
    timeField: args.timeField,
    sourceTrust: args.sourceTrust,
    traceId: ctx.traceId,
  };
  if (!args.includeGraph) {
    return services.searchService
      .search(args.query, ctx.workspaceId, options)
      .map((results) => ({ results: results.map(toHit) }));
  }
  return services.searchService
    .searchWithGraphContext(args.query, ctx.workspaceId, options)
    .map(({ results, graphContext }) => ({
      results: results.map(toHit),
      ...(graphContext ? { graphContext: toGraphContext(graphContext) } : {}),
    }));
};

export const artifactSearch = defineTool({
  name: "artifact_search",
  description: artifactSearchDescription,
  input: artifactSearchInput,
  output: artifactSearchOutput,
  writes: false,
  mutating: false,
  // Steers the two mistakes small models make here: sending a keyword soup
  // instead of a natural-language query, and inventing filter values rather
  // than combining the declared ones.
  inputExamples: [
    { query: "how did we decide on the ingestion queue design" },
    {
      query: "notes about the pricing model",
      type: "markdown",
      limit: 10,
      timeField: "occurred",
      dateFrom: "2026-01-01T00:00:00Z",
    },
  ],
  execute: executeArtifactSearch,
});
