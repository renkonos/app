import type { ResultAsync } from "@onrails/result";
import { InferenceProviderSchema } from "@renkonos/core";
import { jobModelFields } from "@renkonos/ingestion";
import { z } from "zod";
import { preflightIngestionModels } from "./preflight-models";
import { enqueueAndAwaitIngestion } from "./queued-ingestion";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool, LONG_RUNNING_TOOL_TIMEOUT_MS } from "./types";

export const artifactIngestWebDescription =
  "Persist a web URL into memory by fetching, cleaning, chunking, and " +
  "embedding it. Use web_fetch when you only need to read the page for this " +
  "turn; reach for this only when the user wants to keep it.";

export const artifactIngestWebInput = z.object({
  url: z.string().url().describe("The URL to fetch"),
  title: z.string().optional().describe("Optional title override"),
  embeddingModel: z.string().optional(),
  completionModel: z.string().optional(),
  extractionModel: z.string().optional(),
  extractionProvider: InferenceProviderSchema.optional(),
  extractGraph: z
    .boolean()
    .optional()
    .describe("Extract entities and relations"),
});

export type ArtifactIngestWebInput = z.infer<typeof artifactIngestWebInput>;

export const artifactIngestWebOutput = z.object({
  artifactId: z.uuid(),
  title: z.string(),
  url: z.string().url(),
});

export type ArtifactIngestWebOutput = z.infer<typeof artifactIngestWebOutput>;

export function executeArtifactIngestWeb(
  args: ArtifactIngestWebInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactIngestWebOutput, Error> {
  const extractGraph = Boolean(args.extractGraph);
  return preflightIngestionModels(services, ctx, {
    embeddingModel: args.embeddingModel,
    extractGraph,
  }).andThen((models) =>
    enqueueAndAwaitIngestion(
      {
        kind: "web",
        url: args.url,
        title: args.title,
        ...jobModelFields(models),
        extractGraph,
      },
      services,
      ctx,
    ).map((artifact) => ({
      artifactId: artifact.id,
      title: artifact.title,
      url: args.url,
    })),
  );
}

export const artifactIngestWeb = defineTool({
  name: "artifact_ingest_web",
  description: artifactIngestWebDescription,
  input: artifactIngestWebInput,
  output: artifactIngestWebOutput,
  writes: true,
  mutating: true,
  openWorld: true,
  timeoutMs: LONG_RUNNING_TOOL_TIMEOUT_MS,
  execute: executeArtifactIngestWeb,
});
