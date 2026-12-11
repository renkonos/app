import {
  okAsync,
  type ResultAsync,
  ResultAsync as ResultAsyncNS,
} from "@onrails/result";
import type { GraphContext, SearchResult } from "@renkonos/search";
import { z } from "zod";
import { toHit } from "./artifact-search";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const memorySearchDescription =
  "Orchestrated memory search: combines chunk hits (artifact search) and " +
  "graph facts (entities + relations) into one ranked response, with " +
  "optional grounding evidence attached. Use this instead of separately " +
  "calling artifact_search and graph_search when a query could be answered " +
  "by either.";

export const memorySearchInput = z.object({
  query: z.string().describe("Natural language query"),
  scopes: z
    .array(z.enum(["artifacts", "graph"]))
    .min(1)
    .optional()
    .default(["artifacts", "graph"])
    .describe(
      "Which retrieval branches to draw on. Both (default): fused hybrid " +
        'search with graph context attached. "artifacts" only: plain ' +
        'chunk search, no graph context. "graph" only: graph-walk-only ' +
        "retrieval (isolates the graph branch) — use when the query names " +
        "an entity and you want graph facts, not just prose hits.",
    ),
  type: z.string().optional().describe("Filter by artifact type"),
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
        "the artifact was recorded, 'occurred' is when its content is about.",
    ),
  asOf: z.iso
    .datetime()
    .optional()
    .describe(
      "As-of timestamp (ISO 8601) for point-in-time queries: graph relations " +
        "are filtered to those valid at this instant, so the answer reflects " +
        "what was true then. Distinct from dateFrom/dateTo, which filter " +
        "which artifacts are searched by when they were recorded. Omit for " +
        "current state.",
    ),
  limit: z.number().optional().default(5),
  includeEvidence: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "Attach grounding source chunks for each graph entity in the " +
        "response (via graph_get_evidence). Entities only, not relations.",
    ),
});

export type MemorySearchInput = z.infer<typeof memorySearchInput>;

export const memorySearchOutput = z.object({
  results: z.array(
    z.object({
      artifactId: z.uuid(),
      artifactTitle: z.string(),
      artifactType: z.string(),
      chunkId: z.uuid(),
      chunkIndex: z.number().int().nonnegative(),
      content: z.string(),
      /** null when the hit has no vector distance (lexical/graph-only match). */
      distance: z.number().nullable(),
      sourceTrust: z.enum(["user", "web", "upload", "agent"]),
      lexicalScore: z.number().optional(),
      graphScore: z.number().optional(),
    }),
  ),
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
          fromId: z.uuid(),
          toId: z.uuid(),
          type: z.string(),
          weight: z.number(),
          confidence: z.number(),
          validFrom: z.string().nullable(),
          validTo: z.string().nullable(),
        }),
      ),
    })
    .optional(),
  evidence: z
    .array(
      z.object({
        entityId: z.uuid(),
        entityName: z.string(),
        chunks: z.array(
          z.object({
            artifactId: z.uuid(),
            artifactTitle: z.string(),
            chunkId: z.uuid(),
            chunkContent: z.string(),
          }),
        ),
      }),
    )
    .optional(),
});

export type MemorySearchOutput = z.infer<typeof memorySearchOutput>;

const toGraphContext = (
  graphContext: GraphContext,
): NonNullable<MemorySearchOutput["graphContext"]> => ({
  entities: graphContext.entities.map((e) => ({
    id: e.id,
    name: e.name,
    type: e.type,
  })),
  relations: graphContext.relations.map((rel) => ({
    fromId: rel.fromId,
    toId: rel.toId,
    type: rel.type,
    weight: rel.weight,
    confidence: rel.confidence,
    validFrom: rel.validFrom,
    validTo: rel.validTo,
  })),
});

const fetchEvidence = (
  entities: GraphContext["entities"],
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<NonNullable<MemorySearchOutput["evidence"]>, Error> =>
  ResultAsyncNS.combine(
    entities.map((entity) =>
      services.graphService
        .getEvidence(entity.id, ctx.workspaceId)
        .map((rows) => ({
          entityId: entity.id,
          entityName: entity.name,
          chunks: rows.map((row) => ({
            artifactId: row.artifact.id,
            artifactTitle: row.artifact.title,
            chunkId: row.chunk.id,
            chunkContent: row.chunk.content,
          })),
        })),
    ),
  );

export const executeMemorySearch = (
  args: MemorySearchInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<MemorySearchOutput, Error> => {
  const wantsArtifacts = args.scopes.includes("artifacts");
  const wantsGraph = args.scopes.includes("graph");

  const options = {
    limit: args.limit,
    type: args.type,
    dateFrom: args.dateFrom,
    dateTo: args.dateTo,
    timeField: args.timeField,
    asOf: args.asOf,
    traceId: ctx.traceId,
    ...(wantsGraph && !wantsArtifacts ? { isolateArm: "graph" as const } : {}),
  };

  const searchResult: ResultAsync<
    { results: SearchResult[]; graphContext?: GraphContext },
    Error
  > = wantsGraph
    ? services.searchService.searchWithGraphContext(
        args.query,
        ctx.workspaceId,
        options,
      )
    : services.searchService
        .search(args.query, ctx.workspaceId, options)
        .map((results) => ({ results, graphContext: undefined }));

  return searchResult.andThen(({ results, graphContext }) => {
    const base: MemorySearchOutput = {
      results: results.map(toHit),
      ...(graphContext ? { graphContext: toGraphContext(graphContext) } : {}),
    };

    return !args.includeEvidence || !graphContext?.entities.length
      ? okAsync(base)
      : fetchEvidence(graphContext.entities, services, ctx).map((evidence) => ({
          ...base,
          evidence,
        }));
  });
};

export const memorySearch = defineTool({
  name: "memory_search",
  description: memorySearchDescription,
  input: memorySearchInput,
  output: memorySearchOutput,
  writes: false,
  mutating: false,
  execute: executeMemorySearch,
});
