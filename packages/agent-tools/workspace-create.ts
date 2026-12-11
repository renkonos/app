import {
  toWorkspaceDto,
  WorkspaceCreateInputSchema,
  WorkspaceDtoSchema,
} from "@renkonos/core";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const workspaceCreateDescription =
  "Create a new RenkonOS workspace and return its id. Required before ingesting into a new isolation boundary.";

export const workspaceCreateInput = WorkspaceCreateInputSchema;

export const workspaceCreateOutput = z.object({
  workspace: WorkspaceDtoSchema,
});

export const executeWorkspaceCreate = (
  args: z.infer<typeof workspaceCreateInput>,
  services: AgentToolServices,
  _ctx: ToolCtx,
) =>
  services.workspaceRepo
    .create(args)
    .map((workspace) => ({ workspace: toWorkspaceDto(workspace) }));

export const workspaceCreate = defineTool({
  name: "workspace_create",
  description: workspaceCreateDescription,
  input: workspaceCreateInput,
  output: workspaceCreateOutput,
  writes: true,
  mutating: true,
  execute: executeWorkspaceCreate,
});
