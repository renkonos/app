import type { ResultAsync } from "@onrails/result";
import { isRelationCurrentlyValid, isRelationValidAt } from "@renkonos/core";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";

/**
 * Sandbox-only companion to `graph_get_neighborhood`. Deliberately not
 * registered in `sharedTools`: a chat-level tool returning a whole subgraph
 * blows the model's context, whereas inside `memory_query` the program can
 * fold it down before anything reaches the transcript. The win is call
 * budget — a 4-hop walk costs 1 call here versus a per-entity fan-out that
 * runs into MAX_SDK_CALLS.
 */
export const graphGetSubgraphInput = z.object({
  entityId: z.uuid().describe("The UUID of the seed entity"),
  hops: z
    .number()
    .int()
    .min(1)
    .max(4)
    .default(2)
    .describe("How many edges out from the seed to walk"),
  asOf: z.iso
    .datetime()
    .optional()
    .describe(
      "As-of timestamp (ISO 8601): only relations whose validity window " +
        "covers this instant are returned. Omit for current state.",
    ),
});

export type GraphGetSubgraphInput = z.infer<typeof graphGetSubgraphInput>;

const entityShape = z.object({
  id: z.uuid(),
  name: z.string(),
  type: z.string(),
});

export const graphGetSubgraphOutput = z.object({
  seed: entityShape,
  entities: z.array(entityShape),
  relations: z.array(
    z.object({
      relationId: z.uuid(),
      type: z.string(),
      fromId: z.uuid(),
      toId: z.uuid(),
      weight: z.number(),
      confidence: z.number(),
      /** As in graph_get_neighborhood: evaluated against now, not `asOf`. */
      former: z.boolean(),
      validFrom: z.string().optional(),
      validTo: z.string().optional(),
    }),
  ),
});

export type GraphGetSubgraphOutput = z.infer<typeof graphGetSubgraphOutput>;

export const executeGraphGetSubgraph = (
  args: GraphGetSubgraphInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<GraphGetSubgraphOutput, Error> => {
  const asOf = args.asOf ? new Date(args.asOf) : undefined;

  return services.graphService
    .getSubgraph(args.entityId, ctx.workspaceId, args.hops)
    .map((sub) => ({
      seed: { id: sub.seed.id, name: sub.seed.name, type: sub.seed.type },
      entities: sub.entities.map((e) => ({
        id: e.id,
        name: e.name,
        type: e.type,
      })),
      relations: sub.relations
        .filter((r) => isRelationValidAt(r, asOf))
        .map((r) => ({
          relationId: r.id,
          type: r.type,
          fromId: r.fromId,
          toId: r.toId,
          weight: r.weight,
          confidence: r.confidence,
          former: !isRelationCurrentlyValid(r),
          ...(r.validFrom ? { validFrom: r.validFrom.toISOString() } : {}),
          ...(r.validTo ? { validTo: r.validTo.toISOString() } : {}),
        })),
    }));
};
