import type { ResultAsync } from "@onrails/result";
import { InferenceProviderSchema } from "@renkonos/core";
import { jobModelFields } from "@renkonos/ingestion";
import { z } from "zod";
import { preflightIngestionModels } from "./preflight-models";
import { enqueueAndAwaitIngestion } from "./queued-ingestion";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool, LONG_RUNNING_TOOL_TIMEOUT_MS } from "./types";

export const artifactIngestDescription =
  "Ingest a new artifact into the knowledge graph";

export const artifactIngestInput = z.object({
  title: z.string().describe("Title of the artifact"),
  type: z.string().describe("Content type (e.g. 'documentation')"),
  content: z.string().describe("The raw content to ingest"),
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

export type ArtifactIngestInput = z.infer<typeof artifactIngestInput>;

export const artifactIngestOutput = z.object({
  artifactId: z.uuid(),
  title: z.string(),
  type: z.string(),
});

export type ArtifactIngestOutput = z.infer<typeof artifactIngestOutput>;

export function executeArtifactIngest(
  args: ArtifactIngestInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactIngestOutput, Error> {
  const extractGraph = Boolean(args.extractGraph);
  return preflightIngestionModels(services, ctx, {
    embeddingModel: args.embeddingModel,
    extractGraph,
  }).andThen((models) =>
    enqueueAndAwaitIngestion(
      {
        kind: "text",
        title: args.title,
        type: args.type,
        content: args.content,
        metadata: args.metadata ?? {},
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

export const artifactIngest = defineTool({
  name: "artifact_ingest",
  description: artifactIngestDescription,
  input: artifactIngestInput,
  output: artifactIngestOutput,
  writes: true,
  mutating: true,
  timeoutMs: LONG_RUNNING_TOOL_TIMEOUT_MS,
  execute: executeArtifactIngest,
});
