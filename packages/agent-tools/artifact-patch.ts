import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const artifactPatchDescription =
  "Update an existing artifact's title, type, or metadata without touching " +
  "its content. Returns immediately — nothing is re-chunked, re-embedded, or " +
  "re-extracted, and search hits and graph references are untouched. Use this " +
  "for renaming or re-tagging; use artifact_update only when the body itself " +
  "changes. `metadata` replaces the stored object wholesale rather than " +
  "merging into it. At least one of title, type, or metadata is required.";

export const artifactPatchInput = z.object({
  artifactId: z.uuid().describe("The UUID of the artifact to patch"),
  title: z.string().optional().describe("New title (unchanged if omitted)"),
  type: z
    .string()
    .optional()
    .describe("New content type, e.g. 'documentation' (unchanged if omitted)"),
  metadata: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Replacement metadata object (unchanged if omitted)"),
});

export type ArtifactPatchInput = z.infer<typeof artifactPatchInput>;

export const artifactPatchOutput = z.object({
  artifactId: z.uuid(),
  title: z.string(),
  type: z.string(),
});

export type ArtifactPatchOutput = z.infer<typeof artifactPatchOutput>;

export const executeArtifactPatch = (
  args: ArtifactPatchInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactPatchOutput, Error> =>
  services.artifactRepo
    .patch(args.artifactId, ctx.workspaceId, {
      title: args.title,
      type: args.type,
      metadata: args.metadata,
    })
    .map((artifact) => ({
      artifactId: artifact.id,
      title: artifact.title,
      type: artifact.type,
    }));

export const artifactPatch = defineTool({
  name: "artifact_patch",
  description: artifactPatchDescription,
  input: artifactPatchInput,
  output: artifactPatchOutput,
  writes: true,
  // Gated like every other artifact writer: without this, content surfaced by
  // a retrieval tool earlier in the same turn could drive a rename.
  mutating: true,
  idempotent: true,
  execute: executeArtifactPatch,
});
