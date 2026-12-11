import type { ResultAsync } from "@onrails/result";
import { EntityTypeSchema } from "@renkonos/core";
import { z } from "zod";
import { type AgentToolServices, defineTool, type ToolCtx } from "./types";

export const graphSearchDescription =
  "Search for specific entities in the knowledge graph";

export const graphSearchInput = z.object({
  query: z.string().describe("Entity name or alias to look up"),
  type: EntityTypeSchema.optional().describe(
    "Optional entity type; the match is only returned when its type equals this",
  ),
});

export type GraphSearchInput = z.infer<typeof graphSearchInput>;

export const graphSearchOutput = z.object({
  found: z.boolean(),
  entity: z
    .object({
      id: z.uuid(),
      name: z.string(),
      type: z.string(),
      metadata: z.record(z.string(), z.unknown()).nullable(),
    })
    .nullable(),
});

export type GraphSearchOutput = z.infer<typeof graphSearchOutput>;

export const executeGraphSearch = (
  args: GraphSearchInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<GraphSearchOutput, Error> =>
  services.entityRepo.findByName(args.query, ctx.workspaceId).map(
    (entity): GraphSearchOutput =>
      // findByName returns at most one entity, so the type filter degrades to
      // "return the match only if its type agrees" — a mismatch is not found.
      entity && (args.type === undefined || entity.type === args.type)
        ? {
            found: true,
            entity: {
              id: entity.id,
              name: entity.name,
              type: entity.type,
              metadata:
                (entity.metadata as Record<string, unknown> | null) ?? null,
            },
          }
        : { found: false, entity: null },
  );

export const graphSearch = defineTool({
  name: "graph_search",
  description: graphSearchDescription,
  input: graphSearchInput,
  output: graphSearchOutput,
  writes: false,
  mutating: false,
  // `query` is an entity name, not a question — the most common misuse.
  inputExamples: [
    { query: "RenkonOS" },
    { query: "Alan Soares", type: "Person" },
  ],
  execute: executeGraphSearch,
});
