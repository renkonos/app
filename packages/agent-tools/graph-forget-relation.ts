import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const graphForgetRelationDescription =
  "Forget (permanently delete) a single relation from the knowledge graph. " +
  "Its evidence links cascade away. Destructive and irreversible.";

export const graphForgetRelationInput = z.object({
  relationId: z.uuid().describe("The UUID of the relation to forget"),
});

export type GraphForgetRelationInput = z.infer<typeof graphForgetRelationInput>;

export const graphForgetRelationOutput = z.object({
  relationId: z.uuid(),
});

export type GraphForgetRelationOutput = z.infer<
  typeof graphForgetRelationOutput
>;

export const executeGraphForgetRelation = (
  args: GraphForgetRelationInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<GraphForgetRelationOutput, Error> =>
  services.graphService
    .forgetRelation(args.relationId, ctx.workspaceId)
    .map(() => ({ relationId: args.relationId }));

export const graphForgetRelation = defineTool({
  name: "graph_forget_relation",
  description: graphForgetRelationDescription,
  input: graphForgetRelationInput,
  output: graphForgetRelationOutput,
  writes: true,
  mutating: true,
  idempotent: true,
  execute: executeGraphForgetRelation,
});
