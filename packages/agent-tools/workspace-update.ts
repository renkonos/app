import {
  toWorkspaceDto,
  WorkspaceDtoSchema,
  WorkspaceUpdateInputSchema,
} from "@renkonos/core";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const workspaceUpdateDescription =
  "Update a workspace's display name, description, icon (emoji or Lucide name), theme override, default embedding provider/model for ingest, or timezone (an IANA name like `Pacific/Auckland`, which sets the frame for day/week/month bucketing and relative dates).";

/**
 * Tool input deliberately omits `workspaceId`: the workspace to update is
 * taken from the trusted call context (`ctx.workspaceId`), never from
 * model-supplied arguments. Accepting it from the model would let a caller
 * scoped to one workspace patch any other. See `executeWorkspaceUpdate`.
 */
export const workspaceUpdateInput = WorkspaceUpdateInputSchema.omit({
  workspaceId: true,
});

export const workspaceUpdateOutput = z.object({
  workspace: WorkspaceDtoSchema,
});

export const executeWorkspaceUpdate = (
  args: z.infer<typeof workspaceUpdateInput>,
  services: AgentToolServices,
  ctx: ToolCtx,
) =>
  services.workspaceRepo
    .patch({ ...args, workspaceId: ctx.workspaceId })
    .map((workspace) => ({ workspace: toWorkspaceDto(workspace) }));

export const workspaceUpdate = defineTool({
  name: "workspace_update",
  description: workspaceUpdateDescription,
  input: workspaceUpdateInput,
  output: workspaceUpdateOutput,
  writes: true,
  mutating: true,
  idempotent: true,
  execute: executeWorkspaceUpdate,
});
