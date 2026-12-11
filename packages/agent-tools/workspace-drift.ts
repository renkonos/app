import type { ResultAsync } from "@onrails/result";
import type { WorkspaceDrift } from "@renkonos/core";
import { WorkspaceDriftSchema } from "@renkonos/core";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const workspaceDriftDescription =
  "Report what changed in this workspace since a timestamp: artifacts, " +
  "entities, and relations created on or after `since`, newest first, with " +
  "per-collection totals. Call at session start to catch up on new context.";

export const workspaceDriftInput = z.object({
  since: z
    .string()
    .datetime()
    .describe(
      "ISO 8601 timestamp; report what changed in the workspace on or after it.",
    ),
  limit: z
    .number()
    .int()
    .positive()
    .max(100)
    .optional()
    .describe("Max items per collection (default 20). Totals are unaffected."),
});

export type WorkspaceDriftInput = z.infer<typeof workspaceDriftInput>;

export const workspaceDriftOutput = WorkspaceDriftSchema;

export type WorkspaceDriftOutput = typeof workspaceDriftOutput;

export const executeWorkspaceDrift = (
  args: WorkspaceDriftInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<WorkspaceDrift, Error> =>
  services.workspaceDriftRepo.since(ctx.workspaceId, new Date(args.since), {
    limit: args.limit,
  });

export const workspaceDrift = defineTool({
  name: "workspace_drift",
  description: workspaceDriftDescription,
  input: workspaceDriftInput,
  output: workspaceDriftOutput,
  writes: false,
  mutating: false,
  execute: executeWorkspaceDrift,
});
