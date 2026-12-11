import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const graphAddObservationsDescription =
  "Append one or more discrete observations (facts) to an existing entity. " +
  "Fails if the entity does not exist. Use to enrich an entity without a " +
  "full re-ingest.";

export const graphAddObservationsInput = z.object({
  entityId: z.uuid().describe("The UUID of the entity to enrich"),
  observations: z
    .array(z.string().min(1))
    .min(1)
    .describe("Discrete facts to append to the entity"),
});

export type GraphAddObservationsInput = z.infer<
  typeof graphAddObservationsInput
>;

export const graphAddObservationsOutput = z.object({
  entityId: z.uuid(),
  added: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});

export type GraphAddObservationsOutput = z.infer<
  typeof graphAddObservationsOutput
>;

export const executeGraphAddObservations = (
  args: GraphAddObservationsInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<GraphAddObservationsOutput, Error> =>
  services.graphService.addObservations(
    args.entityId,
    ctx.workspaceId,
    args.observations,
  );

export const graphAddObservations = defineTool({
  name: "graph_add_observations",
  description: graphAddObservationsDescription,
  input: graphAddObservationsInput,
  output: graphAddObservationsOutput,
  writes: true,
  mutating: true,
  execute: executeGraphAddObservations,
});
