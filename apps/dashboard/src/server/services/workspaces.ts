import {
  type WorkspaceCreateInput,
  WorkspaceCreateInputSchema,
  type WorkspaceUpdateInput,
  WorkspaceUpdateInputSchema,
} from "@renkonos/core";
import { createServerFn } from "@tanstack/react-start";
import { getDashboardServices } from "~/server/agent/services";
import { authMiddleware } from "~/server/middleware/session";
import { unwrapOrThrow } from "./unwrap";

export const listWorkspaces = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const { toolServices } = await getDashboardServices();
    return unwrapOrThrow(await toolServices.workspaceRepo.list());
  });

export const createWorkspace = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: WorkspaceCreateInput) =>
    WorkspaceCreateInputSchema.parse(data),
  )
  .handler(async ({ data }) => {
    const { toolServices } = await getDashboardServices();
    return unwrapOrThrow(await toolServices.workspaceRepo.create(data));
  });

export const updateWorkspace = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: WorkspaceUpdateInput) =>
    WorkspaceUpdateInputSchema.parse(data),
  )
  .handler(async ({ data }) => {
    const { toolServices } = await getDashboardServices();
    return unwrapOrThrow(await toolServices.workspaceRepo.patch(data));
  });
