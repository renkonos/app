import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const graphMergeEntitiesDescription =
  "Merge two entities into one, redirecting all relations and consolidating aliases";

export const graphMergeEntitiesInput = z.object({
  sourceId: z.uuid().describe("The UUID of the entity to be removed"),
  targetId: z.uuid().describe("The UUID of the entity to keep"),
});

export type GraphMergeEntitiesInput = z.infer<typeof graphMergeEntitiesInput>;

export const graphMergeEntitiesOutput = z.object({
  sourceId: z.uuid(),
  targetId: z.uuid(),
});

export type GraphMergeEntitiesOutput = z.infer<typeof graphMergeEntitiesOutput>;

export const executeGraphMergeEntities = (
  args: GraphMergeEntitiesInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<GraphMergeEntitiesOutput, Error> =>
  services.entityRepo
    .mergeEntities(args.sourceId, args.targetId, ctx.workspaceId)
    .map(() => ({ sourceId: args.sourceId, targetId: args.targetId }));

export const graphMergeEntities = defineTool({
  name: "graph_merge_entities",
  description: graphMergeEntitiesDescription,
  input: graphMergeEntitiesInput,
  output: graphMergeEntitiesOutput,
  writes: true,
  mutating: true,
  execute: executeGraphMergeEntities,
});
