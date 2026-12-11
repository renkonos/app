import { WorkspaceIdSchema } from "@renkonos/core/workspace";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getDashboardServices } from "~/server/agent/services";
import * as db from "~/server/db";
import { authMiddleware } from "~/server/middleware/session";
import { unwrapOrThrow } from "./unwrap";

const WorkspaceShapeInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
});

/** Composition + extraction cadence behind the Overview charts. */
export const getWorkspaceShape = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: unknown) => WorkspaceShapeInputSchema.parse(data))
  .handler(async ({ data }) => {
    await getDashboardServices();
    return unwrapOrThrow(await db.getWorkspaceShapeData(data.workspaceId));
  });
