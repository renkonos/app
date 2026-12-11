import { WorkspaceIdSchema } from "@renkonos/core/workspace";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getDashboardServices } from "~/server/agent/services";
import * as db from "~/server/db";
import { authMiddleware } from "~/server/middleware/session";
import { unwrapOrThrow } from "./unwrap";

const WorkspaceStatsInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
});

export const getWorkspaceStats = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: unknown) => WorkspaceStatsInputSchema.parse(data))
  .handler(async ({ data }) => {
    await getDashboardServices();
    return unwrapOrThrow(await db.getStats(data.workspaceId));
  });
