import type { ResultAsync } from "@onrails/result";
import { errAsync } from "@onrails/result";
import { InferenceProviderSchema } from "@renkonos/core";
import { type JobModelFields, jobModelFields } from "@renkonos/ingestion";
import { z } from "zod";
import { preflightIngestionModels } from "./preflight-models";
import { enqueueAndAwaitIngestion } from "./queued-ingestion";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool, LONG_RUNNING_TOOL_TIMEOUT_MS } from "./types";

export const artifactUpsertDescription =
  "Create-or-update an artifact by a caller-supplied idempotency key " +
  "(externalKey), instead of tracking RenkonOS's own artifactId across " +
  "repeated ingests of the same external source. If no artifact with this " +
  "externalKey exists yet, ingests a new one (title/type required); if one " +
  "already exists, replaces its content in place via artifact_update " +
  "semantics (re-chunk/re-embed/re-extract under the same artifactId).";

export const artifactUpsertInput = z.object({
  externalKey: z
    .string()
    .describe(
      "Caller-supplied idempotency key identifying this artifact across " +
        "repeated calls (e.g. a source URL, file path, or external record " +
        "id). Stored on the artifact's metadata.",
    ),
  content: z.string().describe("The artifact's content"),
  title: z
    .string()
    .optional()
    .describe("Title for the artifact (required when creating)"),
  type: z
    .string()
    .optional()
    .describe("Content type, e.g. 'documentation' (required when creating)"),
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

export type ArtifactUpsertInput = z.infer<typeof artifactUpsertInput>;

export const artifactUpsertOutput = z.object({
  artifactId: z.uuid(),
  title: z.string(),
  type: z.string(),
  created: z.boolean().describe("true if a new artifact was ingested"),
});

export type ArtifactUpsertOutput = z.infer<typeof artifactUpsertOutput>;

const upsertExisting = (
  args: ArtifactUpsertInput,
  existingId: string,
  models: JobModelFields,
  extractGraph: boolean,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactUpsertOutput, Error> =>
  enqueueAndAwaitIngestion(
    {
      kind: "update",
      artifactId: existingId,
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
    created: false,
  }));

const upsertCreate = (
  args: ArtifactUpsertInput,
  models: JobModelFields,
  extractGraph: boolean,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactUpsertOutput, Error> =>
  !args.title || !args.type
    ? errAsync<ArtifactUpsertOutput, Error>(
        new Error(
          `No artifact found for externalKey "${args.externalKey}" — ` +
            "title and type are required to create one.",
        ),
      )
    : enqueueAndAwaitIngestion(
        {
          kind: "text",
          title: args.title,
          type: args.type,
          content: args.content,
          metadata: { ...args.metadata, externalKey: args.externalKey },
          ...jobModelFields(models),
          extractGraph,
        },
        services,
        ctx,
      ).map((artifact) => ({
        artifactId: artifact.id,
        title: artifact.title,
        type: artifact.type,
        created: true,
      }));

export function executeArtifactUpsert(
  args: ArtifactUpsertInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactUpsertOutput, Error> {
  const extractGraph = Boolean(args.extractGraph);

  return services.artifactRepo
    .findByExternalKey(ctx.workspaceId, args.externalKey)
    .andThen((existing) =>
      preflightIngestionModels(services, ctx, {
        embeddingModel: args.embeddingModel,
        extractGraph,
      }).andThen((models) =>
        existing
          ? upsertExisting(
              args,
              existing.id,
              models,
              extractGraph,
              services,
              ctx,
            )
          : upsertCreate(args, models, extractGraph, services, ctx),
      ),
    );
}

export const artifactUpsert = defineTool({
  name: "artifact_upsert",
  description: artifactUpsertDescription,
  input: artifactUpsertInput,
  output: artifactUpsertOutput,
  writes: true,
  mutating: true,
  idempotent: true,
  timeoutMs: LONG_RUNNING_TOOL_TIMEOUT_MS,
  execute: executeArtifactUpsert,
});
