import { toWorkspaceDto, WorkspaceDtoSchema } from "@renkonos/core";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const workspaceListDescription =
  "List registered RenkonOS workspaces (isolation boundaries for knowledge data).";

export const workspaceListInput = z.object({});

export const workspaceListOutput = z.object({
  workspaces: z.array(WorkspaceDtoSchema),
});

export const executeWorkspaceList = (
  _args: z.infer<typeof workspaceListInput>,
  services: AgentToolServices,
  _ctx: ToolCtx,
) =>
  services.workspaceRepo
    .list()
    .map((workspaces) => ({ workspaces: workspaces.map(toWorkspaceDto) }));

export const workspaceList = defineTool({
  name: "workspace_list",
  description: workspaceListDescription,
  input: workspaceListInput,
  output: workspaceListOutput,
  writes: false,
  mutating: false,
  execute: executeWorkspaceList,
});
