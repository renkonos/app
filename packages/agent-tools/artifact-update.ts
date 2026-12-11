import type { ResultAsync } from "@onrails/result";
import { InferenceProviderSchema } from "@renkonos/core";
import { jobModelFields } from "@renkonos/ingestion";
import { z } from "zod";
import { preflightIngestionModels } from "./preflight-models";
import { enqueueAndAwaitIngestion } from "./queued-ingestion";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool, LONG_RUNNING_TOOL_TIMEOUT_MS } from "./types";

export const artifactUpdateDescription =
  "Replace an existing artifact's content in place — re-chunks, re-embeds, " +
  "and (optionally) re-extracts entities/relations under the same " +
  "artifactId instead of a forget-then-reingest round trip. Preserves " +
  "search hits and graph references pointed at the artifact. Entities " +
  "orphaned by the content change are cleaned up automatically. This is " +
  "expensive and slow; to change only the title, type, or metadata, use " +
  "artifact_patch instead.";

export const artifactUpdateInput = z.object({
  artifactId: z.uuid().describe("The UUID of the artifact to update"),
  content: z.string().describe("The revised content to replace it with"),
  title: z.string().optional().describe("New title (unchanged if omitted)"),
  type: z
    .string()
    .optional()
    .describe("New content type (unchanged if omitted)"),
  metadata: z.record(z.string(), z.unknown()).optional(),
  embeddingModel: z.string().optional(),
  completionModel: z.string().optional(),
  extractionModel: z.string().optional(),
  extractionProvider: InferenceProviderSchema.optional(),
  model: z.string().optional().describe("Alias for completionModel"),
  extractGraph: z
    .boolean()
    .optional()
    .describe("Extract entities and relations (slower)"),
});

export type ArtifactUpdateInput = z.infer<typeof artifactUpdateInput>;

export const artifactUpdateOutput = z.object({
  artifactId: z.uuid(),
  title: z.string(),
  type: z.string(),
});

export type ArtifactUpdateOutput = z.infer<typeof artifactUpdateOutput>;

export function executeArtifactUpdate(
  args: ArtifactUpdateInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactUpdateOutput, Error> {
  const extractGraph = Boolean(args.extractGraph);
  return preflightIngestionModels(services, ctx, {
    embeddingModel: args.embeddingModel,
    extractGraph,
  }).andThen((models) =>
    enqueueAndAwaitIngestion(
      {
        kind: "update",
        artifactId: args.artifactId,
        content: args.content,
        title: args.title,
        type: args.type,
        metadata: args.metadata,
        ...jobModelFields(models),
        extractGraph,
      },
      services,
      ctx,
    ).map((artifact) => ({
      artifactId: artifact.id,
      title: artifact.title,
      type: artifact.type,
    })),
  );
}

export const artifactUpdate = defineTool({
  name: "artifact_update",
  description: artifactUpdateDescription,
  input: artifactUpdateInput,
  output: artifactUpdateOutput,
  writes: true,
  mutating: true,
  idempotent: true,
  timeoutMs: LONG_RUNNING_TOOL_TIMEOUT_MS,
  execute: executeArtifactUpdate,
});
