import { WorkspaceIdSchema } from "@renkonos/core/workspace";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import * as db from "~/server/db";
import { authMiddleware } from "~/server/middleware/session";

const WorkspaceDriftInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  /** ISO 8601; defaults to the epoch (most-recent-N) when omitted. */
  since: z.iso.datetime().optional(),
  limit: z.number().int().positive().max(100).optional(),
});

/**
 * Workspace structural delta for the dashboard activity feed — the same
 * storage query the `workspace_drift` agent tool uses.
 */
export const getWorkspaceDrift = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: unknown) => WorkspaceDriftInputSchema.parse(data))
  .handler(({ data }) =>
    db.getWorkspaceDrift(data.workspaceId, {
      since: data.since ? new Date(data.since) : undefined,
      limit: data.limit,
    }),
  );
