import type { ResultAsync } from "@onrails/result";
import { errAsync } from "@onrails/result";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const workspaceForgetDescription =
  "Forget (permanently delete) a workspace and everything scoped to it: its " +
  "artifacts, chunks, embeddings, entities, relations, evidence, " +
  "conversations, messages, ingestion jobs, and query traces. Destructive and " +
  "irreversible — there is no undo and no soft-delete. Eval run history is " +
  "kept, since it is not workspace-scoped. Requires `confirmName` to exactly " +
  "match the workspace's current name, so a wrong id cannot silently destroy " +
  "the wrong workspace. Refuses the Default workspace.";

export const workspaceForgetInput = z.object({
  workspaceId: z.uuid().describe("The UUID of the workspace to delete"),
  confirmName: z
    .string()
    .describe(
      "The workspace's exact current name. Must match, or the call is refused.",
    ),
});

export type WorkspaceForgetInput = z.infer<typeof workspaceForgetInput>;

export const workspaceForgetOutput = z.object({
  workspaceId: z.uuid(),
  name: z.string(),
  artifactsDeleted: z.number().int().nonnegative(),
  entitiesDeleted: z.number().int().nonnegative(),
  conversationsDeleted: z.number().int().nonnegative(),
  ingestionJobsDeleted: z.number().int().nonnegative(),
  queryTracesDeleted: z.number().int().nonnegative(),
  podcastEpisodesDeleted: z.number().int().nonnegative(),
});

export type WorkspaceForgetOutput = z.infer<typeof workspaceForgetOutput>;

/**
 * The name check is the whole safety story for this tool. Unlike every other
 * workspace tool it takes an explicit `workspaceId` rather than reading
 * `ctx.workspaceId` — deleting the workspace you are scoped to makes no sense
 * — which means a wrong id is a plausible mistake rather than an impossible
 * one. Requiring the caller to also name the target turns a mistyped id into a
 * refusal instead of an unrecoverable deletion.
 */
export const executeWorkspaceForget = (
  args: WorkspaceForgetInput,
  services: AgentToolServices,
  _ctx: ToolCtx,
): ResultAsync<WorkspaceForgetOutput, Error> =>
  services.workspaceRepo.findById(args.workspaceId).andThen((existing) => {
    if (!existing) {
      return errAsync(new Error(`workspace not found: ${args.workspaceId}`));
    }
    if (existing.name !== args.confirmName) {
      return errAsync(
        new Error(
          `confirmName "${args.confirmName}" does not match workspace ${args.workspaceId} ("${existing.name}") — refusing to delete`,
        ),
      );
    }
    return services.workspaceRepo.deleteWithCascade(args.workspaceId);
  });

export const workspaceForget = defineTool({
  name: "workspace_forget",
  description: workspaceForgetDescription,
  input: workspaceForgetInput,
  output: workspaceForgetOutput,
  writes: true,
  mutating: true,
  // Deleting an already-deleted workspace errors rather than succeeding
  // quietly, so this is not idempotent.
  idempotent: false,
  execute: executeWorkspaceForget,
});
