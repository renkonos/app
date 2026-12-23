import {
  okAsync,
  type ResultAsync,
  ResultAsync as ResultAsyncNS,
} from "@onrails/result";
import type { GraphContext, SearchResult } from "@renkonos/search";
import { z } from "zod";
import { artifactSearchOutput, toGraphContext, toHit } from "./artifact-search";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const memorySearchDescription =
  "Orchestrated memory search: combines chunk hits (artifact search) and " +
  "graph facts (entities + relations) into one ranked response, with " +
  "optional grounding evidence attached. Use this instead of separately " +
  "calling artifact_search and graph_search when a query could be answered " +
  "by either. Each hit has `occurredAt` (when its content is about, or null) " +
  "and `createdAt` (when it was recorded); when hits disagree, use them to " +
  "find the newer fact.";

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
      "Attach the source text behind the graph facts: `evidence` has the " +
        "chunks for each entity, `relationEvidence` has the newest chunk " +
        "that states each relation. For the other chunks of a relation, call " +
        "graph_get_evidence with its relationId.",
    ),
});

export type MemorySearchInput = z.infer<typeof memorySearchInput>;

const evidenceChunk = z.object({
  artifactId: z.uuid(),
  artifactTitle: z.string(),
  chunkId: z.uuid(),
  chunkContent: z.string(),
});

export const memorySearchOutput = artifactSearchOutput.extend({
  evidence: z
    .array(
      z.object({
        entityId: z.uuid(),
        entityName: z.string(),
        chunks: z.array(evidenceChunk),
      }),
    )
    .optional(),
  /** Relations without a stored source have no entry. */
  relationEvidence: z
    .array(evidenceChunk.extend({ relationId: z.uuid() }))
    .optional(),
});

export type MemorySearchOutput = z.infer<typeof memorySearchOutput>;

const fetchEntityEvidence = (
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
      : ResultAsyncNS.combineTupleParallel([
          fetchEntityEvidence(graphContext.entities, services, ctx),
          services.graphService.getRelationPassages(
            graphContext.relations.map((relation) => relation.id),
            ctx.workspaceId,
          ),
        ]).map(([evidence, relationEvidence]) => ({
          ...base,
          evidence,
          relationEvidence,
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
