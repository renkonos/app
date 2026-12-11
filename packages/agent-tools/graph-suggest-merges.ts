import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const graphSuggestMergesDescription =
  "Suggest pairs of likely-duplicate entities in the current profile, ranked " +
  "by confidence. Heuristic: alias/name overlap with normalization (case, " +
  "punctuation, common TLDs).";

export const graphSuggestMergesInput = z.object({
  limit: z
    .number()
    .int()
    .positive()
    .max(200)
    .optional()
    .describe("Cap on number of suggestions (default 50)"),
  minConfidence: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe("Drop suggestions below this score (default 0.6)"),
});

export type GraphSuggestMergesInput = z.infer<typeof graphSuggestMergesInput>;

export const graphSuggestMergesOutput = z.object({
  suggestions: z.array(
    z.object({
      source: z.object({
        id: z.uuid(),
        name: z.string(),
        type: z.string(),
      }),
      target: z.object({
        id: z.uuid(),
        name: z.string(),
        type: z.string(),
      }),
      confidence: z.number().min(0).max(1),
      reason: z.string(),
    }),
  ),
});

export type GraphSuggestMergesOutput = z.infer<typeof graphSuggestMergesOutput>;

export const executeGraphSuggestMerges = (
  args: GraphSuggestMergesInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<GraphSuggestMergesOutput, Error> =>
  services.resolutionService
    .suggestMerges(ctx.workspaceId, {
      limit: args.limit,
      minConfidence: args.minConfidence,
    })
    .map((suggestions) => ({
      suggestions: suggestions.map((s) => ({
        source: { id: s.source.id, name: s.source.name, type: s.source.type },
        target: { id: s.target.id, name: s.target.name, type: s.target.type },
        confidence: s.confidence,
        reason: s.reason,
      })),
    }));

export const graphSuggestMerges = defineTool({
  name: "graph_suggest_merges",
  description: graphSuggestMergesDescription,
  input: graphSuggestMergesInput,
  output: graphSuggestMergesOutput,
  writes: false,
  mutating: false,
  execute: executeGraphSuggestMerges,
});
