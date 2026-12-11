import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const graphFeedbackDescription =
  "Record whether a retrieved graph relation was useful, nudging its " +
  "learned weight up (useful) or down (not_useful). Lightweight Hebbian " +
  "signal — weights are bounded and decay toward baseline over time.";

export const graphFeedbackInput = z.object({
  relationId: z
    .string()
    .uuid()
    .describe("The relation (edge) the feedback applies to"),
  feedback: z
    .enum(["useful", "not_useful"])
    .describe(
      "Whether the retrieved relation helped answer the query. " +
        "'useful' strengthens the edge, 'not_useful' weakens it.",
    ),
});

export type GraphFeedbackInput = z.infer<typeof graphFeedbackInput>;

export const graphFeedbackOutput = z.object({
  relationId: z.uuid(),
  /** The edge's weight after applying the feedback. */
  weight: z.number(),
});

export type GraphFeedbackOutput = z.infer<typeof graphFeedbackOutput>;

export const executeGraphFeedback = (
  args: GraphFeedbackInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<GraphFeedbackOutput, Error> =>
  services.graphService
    .applyRelationFeedback(args.relationId, ctx.workspaceId, args.feedback)
    .map((relation) => ({
      relationId: relation.id,
      weight: relation.weight,
    }));

export const graphFeedback = defineTool({
  name: "graph_feedback",
  description: graphFeedbackDescription,
  input: graphFeedbackInput,
  output: graphFeedbackOutput,
  writes: true,
  // Writes a weight delta, but intentionally not HITL-gated: a bounded,
  // self-decaying weight nudge is low-stakes telemetry the user need not
  // approve per call. Pinned by the registry guard test.
  mutating: false,
  execute: executeGraphFeedback,
});
