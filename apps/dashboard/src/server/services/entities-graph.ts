import { WorkspaceIdSchema } from "@renkonos/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getDashboardServices } from "~/server/agent/services";
import {
  createPaginatedResult,
  normalizePagination,
  type PaginatedResult,
} from "~/server/db/pagination";
import { authMiddleware } from "~/server/middleware/session";
import type { EntityDetail, GraphData } from "./dto";
import {
  getGraphView as computeGraphView,
  getGraphData as fetchGraphData,
  type GraphView,
} from "./graph-view";
import { unwrapOrThrow } from "./unwrap";

const ListEntitiesInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  search: z.string().optional(),
  type: z.string().optional(),
  limit: z.number().optional(),
  offset: z.number().optional(),
});

const ProfileInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
});

const ListRelationsInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  fromId: z.string().optional(),
  toId: z.string().optional(),
  type: z.string().optional(),
  limit: z.number().optional(),
  offset: z.number().optional(),
});

const GetEntityInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  entityId: z.string(),
});

type ListEntitiesInput = z.infer<typeof ListEntitiesInputSchema>;
type ProfileInput = z.infer<typeof ProfileInputSchema>;
type ListRelationsInput = z.infer<typeof ListRelationsInputSchema>;
type GetEntityInput = z.infer<typeof GetEntityInputSchema>;

export type EntityListItem = {
  id: string;
  name: string;
  type: string;
  createdAt: string;
};

export type RelationListItem = {
  id: string;
  type: string;
  fromId: string;
  toId: string;
  fromName: string;
  toName: string;
  createdAt: string;
};

export const listEntities = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ListEntitiesInput) => ListEntitiesInputSchema.parse(data))
  .handler(async ({ data }): Promise<PaginatedResult<EntityListItem>> => {
    const services = await getDashboardServices();
    const pagination = normalizePagination(data);
    const paged = await unwrapOrThrow(
      services.entityRepo.listPaginated(data.workspaceId, {
        search: data.search,
        type: data.type === "all" ? undefined : data.type,
        limit: pagination.limit,
        offset: pagination.offset,
      }),
    );
    return createPaginatedResult(
      paged.items.map((r) => ({
        id: r.id,
        name: r.name,
        type: r.type,
        createdAt: r.createdAt?.toISOString() ?? "",
      })),
      paged.total,
      pagination,
    );
  });

export const listEntityTypes = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ProfileInput) => ProfileInputSchema.parse(data))
  .handler(async ({ data }): Promise<string[]> => {
    const services = await getDashboardServices();
    return unwrapOrThrow(services.entityRepo.listTypes(data.workspaceId));
  });

export const listRelationTypes = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ProfileInput) => ProfileInputSchema.parse(data))
  .handler(async ({ data }): Promise<string[]> => {
    const services = await getDashboardServices();
    return unwrapOrThrow(services.relationRepo.listTypes(data.workspaceId));
  });

export const listRelations = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ListRelationsInput) => ListRelationsInputSchema.parse(data))
  .handler(async ({ data }): Promise<PaginatedResult<RelationListItem>> => {
    const services = await getDashboardServices();
    const pagination = normalizePagination(data);
    const paged = await unwrapOrThrow(
      services.relationRepo.listPaginated(data.workspaceId, {
        fromId: data.fromId,
        toId: data.toId,
        type: data.type === "all" ? undefined : data.type,
        limit: pagination.limit,
        offset: pagination.offset,
      }),
    );
    return createPaginatedResult(
      paged.items.map((r) => ({
        id: r.id,
        type: r.type,
        fromId: r.fromId,
        toId: r.toId,
        fromName: r.fromName,
        toName: r.toName,
        createdAt: r.createdAt?.toISOString() ?? "",
      })),
      paged.total,
      pagination,
    );
  });

export const getEntity = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: GetEntityInput) => GetEntityInputSchema.parse(data))
  .handler(async ({ data }): Promise<EntityDetail | null> => {
    const services = await getDashboardServices();
    const entity = await unwrapOrThrow(
      services.entityRepo.findById(data.entityId, data.workspaceId),
    );
    if (!entity) return null;

    const entityRelations = await unwrapOrThrow(
      services.relationRepo.listForEntityWithNames(
        data.workspaceId,
        data.entityId,
      ),
    );

    const metadata =
      entity.metadata != null && typeof entity.metadata === "object"
        ? (entity.metadata as object)
        : undefined;

    return {
      id: entity.id,
      name: entity.name,
      type: entity.type,
      workspaceId: entity.workspaceId,
      aliases: entity.aliases,
      metadata,
      createdAt: entity.createdAt?.toISOString() ?? undefined,
      updatedAt: entity.updatedAt?.toISOString() ?? undefined,
      relations: entityRelations,
    };
  });

export const getGraphData = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ProfileInput) => ProfileInputSchema.parse(data))
  .handler(
    async ({ data }): Promise<GraphData> => fetchGraphData(data.workspaceId),
  );

const GraphViewInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  /** Seed entity to center the neighborhood on; absent = default view. */
  focus: z.string().optional(),
  /** Hop depth for the neighborhood; clamped to the UI's 1–4 range. */
  hops: z.number().int().min(1).max(4).optional(),
});

type GraphViewInput = z.infer<typeof GraphViewInputSchema>;

/**
 * The graph route's data source. With a `focus` it returns that node's
 * neighborhood; without one it returns the full graph for small workspaces
 * or a most-connected-seed neighborhood for large ones (see
 * {@link computeGraphView}). Focus/hops live in the URL, so the route loader
 * re-runs this whenever the user focuses a node or changes hop depth.
 */
export const getGraphView = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: GraphViewInput) => GraphViewInputSchema.parse(data))
  .handler(
    async ({ data }): Promise<GraphView> =>
      computeGraphView(data.workspaceId, {
        focus: data.focus,
        hops: data.hops ?? 2,
      }),
  );
