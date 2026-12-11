import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool, LONG_RUNNING_TOOL_TIMEOUT_MS } from "./types";

export const artifactExtractGraphDescription =
  "Backfill the knowledge graph from an existing artifact: extracts " +
  "entities/relations OUT of the artifact's chunks and writes them INTO " +
  "the graph (to read the graph, use graph_search / graph_get_neighborhood). " +
  "Idempotent: skips chunks that already have evidence. Use for artifacts " +
  "ingested without extractGraph=true.";

export const artifactExtractGraphInput = z.object({
  artifactId: z.uuid().describe("The UUID of the artifact"),
  force: z
    .boolean()
    .optional()
    .describe(
      "Re-extract even if chunks already have evidence (default false)",
    ),
  model: z.string().optional().describe("Override the completion model"),
});

export type ArtifactExtractGraphInput = z.infer<
  typeof artifactExtractGraphInput
>;

export const artifactExtractGraphOutput = z.object({
  artifactId: z.uuid(),
  chunksTotal: z.number().int().nonnegative(),
  chunksExtracted: z.number().int().nonnegative(),
  chunksSkipped: z.number().int().nonnegative(),
});

export type ArtifactExtractGraphOutput = z.infer<
  typeof artifactExtractGraphOutput
>;

export const executeArtifactExtractGraph = (
  args: ArtifactExtractGraphInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactExtractGraphOutput, Error> =>
  services.extractionService.extractFromArtifact(
    args.artifactId,
    ctx.workspaceId,
    {
      force: Boolean(args.force),
      model: args.model,
      traceId: ctx.traceId,
    },
  );

export const artifactExtractGraph = defineTool({
  name: "artifact_extract_graph",
  description: artifactExtractGraphDescription,
  input: artifactExtractGraphInput,
  output: artifactExtractGraphOutput,
  writes: true,
  mutating: true,
  timeoutMs: LONG_RUNNING_TOOL_TIMEOUT_MS,
  execute: executeArtifactExtractGraph,
});
