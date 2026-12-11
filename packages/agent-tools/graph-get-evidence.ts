import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const graphGetEvidenceDescription =
  "Get source text fragments for an entity or relation ID";

export const graphGetEvidenceInput = z.object({
  id: z.uuid().describe("The UUID of the entity or relation"),
});

export type GraphGetEvidenceInput = z.infer<typeof graphGetEvidenceInput>;

export const graphGetEvidenceOutput = z.object({
  evidence: z.array(
    z.object({
      artifactId: z.uuid(),
      artifactTitle: z.string(),
      chunkId: z.uuid(),
      chunkContent: z.string(),
    }),
  ),
});

export type GraphGetEvidenceOutput = z.infer<typeof graphGetEvidenceOutput>;

export const executeGraphGetEvidence = (
  args: GraphGetEvidenceInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<GraphGetEvidenceOutput, Error> =>
  services.graphService.getEvidence(args.id, ctx.workspaceId).map((rows) => ({
    evidence: rows.map((row) => ({
      artifactId: row.artifact.id,
      artifactTitle: row.artifact.title,
      chunkId: row.chunk.id,
      chunkContent: row.chunk.content,
    })),
  }));

export const graphGetEvidence = defineTool({
  name: "graph_get_evidence",
  description: graphGetEvidenceDescription,
  input: graphGetEvidenceInput,
  output: graphGetEvidenceOutput,
  writes: false,
  mutating: false,
  execute: executeGraphGetEvidence,
});
