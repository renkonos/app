import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const graphForgetEntityDescription =
  "Forget (permanently delete) an entity from the knowledge graph. Its " +
  "relations and evidence links cascade away. Destructive and irreversible.";

export const graphForgetEntityInput = z.object({
  entityId: z.uuid().describe("The UUID of the entity to forget"),
});

export type GraphForgetEntityInput = z.infer<typeof graphForgetEntityInput>;

export const graphForgetEntityOutput = z.object({
  entityId: z.uuid(),
});

export type GraphForgetEntityOutput = z.infer<typeof graphForgetEntityOutput>;

export const executeGraphForgetEntity = (
  args: GraphForgetEntityInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<GraphForgetEntityOutput, Error> =>
  services.graphService
    .forgetEntity(args.entityId, ctx.workspaceId)
    .map(() => ({ entityId: args.entityId }));

export const graphForgetEntity = defineTool({
  name: "graph_forget_entity",
  description: graphForgetEntityDescription,
  input: graphForgetEntityInput,
  output: graphForgetEntityOutput,
  writes: true,
  mutating: true,
  idempotent: true,
  execute: executeGraphForgetEntity,
});
