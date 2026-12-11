import type { ResultAsync } from "@onrails/result";
import { isRelationCurrentlyValid, isRelationValidAt } from "@renkonos/core";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const graphGetNeighborhoodDescription =
  "Get all connections for a specific entity ID";

export const graphGetNeighborhoodInput = z.object({
  entityId: z.uuid().describe("The UUID of the entity"),
  asOf: z.iso
    .datetime()
    .optional()
    .describe(
      "As-of timestamp (ISO 8601): only relations whose validity window " +
        "covers this instant are returned. Omit for current state.",
    ),
});

export type GraphGetNeighborhoodInput = z.infer<
  typeof graphGetNeighborhoodInput
>;

export const graphGetNeighborhoodOutput = z.object({
  entity: z.object({
    id: z.uuid(),
    name: z.string(),
    type: z.string(),
  }),
  relations: z.array(
    z.object({
      relationId: z.uuid(),
      type: z.string(),
      direction: z.enum(["in", "out"]),
      weight: z.number(),
      /** Extraction confidence in [0,1]. */
      confidence: z.number(),
      /**
       * Former-fact flag: validTo is set and in the past. Always evaluated
       * against now, never against `asOf`, so an as-of query can tell a fact
       * that held then and still holds from one that has since ended.
       */
      former: z.boolean(),
      /** Validity window as ISO strings, when set. */
      validFrom: z.string().optional(),
      validTo: z.string().optional(),
      neighbor: z.object({
        id: z.uuid(),
        name: z.string(),
        type: z.string(),
      }),
    }),
  ),
});

export type GraphGetNeighborhoodOutput = z.infer<
  typeof graphGetNeighborhoodOutput
>;

export const executeGraphGetNeighborhood = (
  args: GraphGetNeighborhoodInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<GraphGetNeighborhoodOutput, Error> => {
  const asOf = args.asOf ? new Date(args.asOf) : undefined;

  return services.graphService
    .getNeighborhood(args.entityId, ctx.workspaceId)
    .map((n) => ({
      entity: { id: n.entity.id, name: n.entity.name, type: n.entity.type },
      relations: n.relations
        .filter((r) => isRelationValidAt(r.relation, asOf))
        .map((r) => ({
          relationId: r.relation.id,
          type: r.relation.type,
          direction: r.direction,
          weight: r.relation.weight,
          confidence: r.relation.confidence,
          former: !isRelationCurrentlyValid(r.relation),
          ...(r.relation.validFrom
            ? { validFrom: r.relation.validFrom.toISOString() }
            : {}),
          ...(r.relation.validTo
            ? { validTo: r.relation.validTo.toISOString() }
            : {}),
          neighbor: {
            id: r.neighbor.id,
            name: r.neighbor.name,
            type: r.neighbor.type,
          },
        })),
    }));
};

export const graphGetNeighborhood = defineTool({
  name: "graph_get_neighborhood",
  description: graphGetNeighborhoodDescription,
  input: graphGetNeighborhoodInput,
  output: graphGetNeighborhoodOutput,
  writes: false,
  mutating: false,
  execute: executeGraphGetNeighborhood,
});
