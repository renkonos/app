import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const artifactForgetDescription =
  "Forget (permanently delete) an artifact and everything derived from it: " +
  "its chunks, embeddings, and evidence cascade away, and any entity left " +
  "with no remaining evidence is cleaned up. Destructive and irreversible.";

export const artifactForgetInput = z.object({
  artifactId: z.uuid().describe("The UUID of the artifact to forget"),
});

export type ArtifactForgetInput = z.infer<typeof artifactForgetInput>;

export const artifactForgetOutput = z.object({
  artifactId: z.uuid(),
  /** Entities removed because forgetting the artifact left them with no evidence. */
  orphanEntitiesRemoved: z.number().int().nonnegative(),
});

export type ArtifactForgetOutput = z.infer<typeof artifactForgetOutput>;

export const executeArtifactForget = (
  args: ArtifactForgetInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactForgetOutput, Error> =>
  services.artifactRepo
    .delete(args.artifactId, ctx.workspaceId)
    // Deleting the artifact cascades chunks → embeddings + evidence; entities
    // that were only attested by this artifact are now orphans.
    .andThen(() => services.entityRepo.deleteOrphans(ctx.workspaceId))
    .map((orphanEntitiesRemoved) => ({
      artifactId: args.artifactId,
      orphanEntitiesRemoved,
    }));

export const artifactForget = defineTool({
  name: "artifact_forget",
  description: artifactForgetDescription,
  input: artifactForgetInput,
  output: artifactForgetOutput,
  writes: true,
  mutating: true,
  idempotent: true,
  execute: executeArtifactForget,
});
