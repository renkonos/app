import type { ResultAsync } from "@onrails/result";
import type { UpdateRelationFields } from "@renkonos/storage";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const graphUpdateRelationDescription =
  "Patch a relation's learned weight and/or its temporal validity window " +
  "(validFrom/validTo). Pass null for a validity bound to clear it " +
  "(unbounded). Provide at least one field to change.";

export const graphUpdateRelationInput = z
  .object({
    relationId: z.uuid().describe("The UUID of the relation to patch"),
    weight: z.number().optional().describe("New learned edge weight"),
    validFrom: z
      .string()
      .datetime()
      .nullable()
      .optional()
      .describe("Validity start (ISO 8601), or null to clear"),
    validTo: z
      .string()
      .datetime()
      .nullable()
      .optional()
      .describe("Validity end (ISO 8601), or null to clear (still valid)"),
  })
  .refine(
    (d) =>
      d.weight !== undefined ||
      d.validFrom !== undefined ||
      d.validTo !== undefined,
    { message: "Provide at least one of weight, validFrom, validTo" },
  );

export type GraphUpdateRelationInput = z.infer<typeof graphUpdateRelationInput>;

export const graphUpdateRelationOutput = z.object({
  relationId: z.uuid(),
  weight: z.number(),
  validFrom: z.string().nullable(),
  validTo: z.string().nullable(),
});

export type GraphUpdateRelationOutput = z.infer<
  typeof graphUpdateRelationOutput
>;

const toDate = (v: string | null): Date | null =>
  v === null ? null : new Date(v);

export const executeGraphUpdateRelation = (
  args: GraphUpdateRelationInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<GraphUpdateRelationOutput, Error> => {
  // Only forward keys the caller actually set; null clears, absent leaves as-is.
  const fields: UpdateRelationFields = {};
  if (args.weight !== undefined) fields.weight = args.weight;
  if (args.validFrom !== undefined) fields.validFrom = toDate(args.validFrom);
  if (args.validTo !== undefined) fields.validTo = toDate(args.validTo);

  return services.graphService
    .updateRelation(args.relationId, ctx.workspaceId, fields)
    .map((relation) => ({
      relationId: relation.id,
      weight: relation.weight,
      validFrom: relation.validFrom ? relation.validFrom.toISOString() : null,
      validTo: relation.validTo ? relation.validTo.toISOString() : null,
    }));
};

export const graphUpdateRelation = defineTool({
  name: "graph_update_relation",
  description: graphUpdateRelationDescription,
  input: graphUpdateRelationInput,
  output: graphUpdateRelationOutput,
  writes: true,
  mutating: true,
  execute: executeGraphUpdateRelation,
});
