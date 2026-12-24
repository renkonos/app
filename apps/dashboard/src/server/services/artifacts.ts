import { WorkspaceIdSchema } from "@renkonos/core";
import type {
  ArtifactStats,
  ArtifactTreeItem,
  RepoGroup,
} from "@renkonos/storage";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getDashboardServices } from "~/server/agent/services";
import {
  createPaginatedResult,
  normalizePagination,
  type PaginatedResult,
} from "~/server/db/pagination";
import { listRecentWebArtifacts as fetchRecentWebArtifacts } from "~/server/db/web-artifact";
import { authMiddleware } from "~/server/middleware/session";
import type { ArtifactDetail, RecentWebArtifact } from "./dto";
import { unwrapOrThrow } from "./unwrap";

const ArtifactInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  artifactId: z.string(),
});

const ListArtifactsInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  search: z.string().optional(),
  repo: z.string().optional(),
  limit: z.number().optional(),
  offset: z.number().optional(),
});

const ListRecentWebArtifactsInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  limit: z.number().optional(),
});

/** Title must be non-empty — the column is `notNull` and a blank title is unusable in lists. */
const UpdateArtifactFieldsInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  artifactId: z.string(),
  title: z.string().trim().min(1).optional(),
  type: z.string().trim().min(1).optional(),
});
type UpdateArtifactFieldsInput = z.infer<
  typeof UpdateArtifactFieldsInputSchema
>;

const WorkspaceScopedSchema = z.object({ workspaceId: WorkspaceIdSchema });
type WorkspaceScopedInput = z.infer<typeof WorkspaceScopedSchema>;

const RepoActionInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  repo: z.string().min(1),
});

const PassageInputSchema = ArtifactInputSchema.extend({
  chunkIndex: z.number().int().nonnegative(),
});

type ArtifactInput = z.infer<typeof ArtifactInputSchema>;
type PassageInput = z.infer<typeof PassageInputSchema>;
type ListArtifactsInput = z.infer<typeof ListArtifactsInputSchema>;
type ListRecentWebArtifactsInput = z.infer<
  typeof ListRecentWebArtifactsInputSchema
>;
type RepoActionInput = z.infer<typeof RepoActionInputSchema>;

export type ArtifactListItem = {
  id: string;
  type: string;
  title: string;
  createdAt: string;
  storageBytes: number;
};

/** Graph counts plus ingestion footprint metadata for the artifact detail page. */
export type ArtifactDetailStats = ArtifactStats & {
  storageBytes: number;
  lastIngestionDurationMs: number | null;
};

/** The text that a citation points at. Null if the passage does not exist. */
export const getArtifactPassage = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: PassageInput) => PassageInputSchema.parse(data))
  .handler(async ({ data }): Promise<string | null> => {
    const { chunkRepo } = await getDashboardServices();
    const [chunk] = await unwrapOrThrow(
      chunkRepo.findByArtifactIdRange(
        data.artifactId,
        data.workspaceId,
        data.chunkIndex,
        data.chunkIndex,
      ),
    );
    return chunk?.content ?? null;
  });

/** Get a single artifact by id, scoped to profile. Returns null if not found. */
export const getArtifact = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ArtifactInput) => ArtifactInputSchema.parse(data))
  .handler(async ({ data }): Promise<ArtifactDetail | null> => {
    const services = await getDashboardServices();
    const artifact = await unwrapOrThrow(
      services.artifactRepo.findById(data.artifactId, data.workspaceId),
    );
    return !artifact
      ? null
      : {
          id: artifact.id,
          type: artifact.type,
          title: artifact.title,
          content: artifact.content,
          contentHash: artifact.contentHash,
          metadata: (artifact.metadata as object) ?? {},
          mimeType: artifact.mimeType,
          hasOriginal: artifact.sourcePath !== null,
          createdAt: artifact.createdAt?.toISOString() ?? "",
          updatedAt: artifact.updatedAt?.toISOString() ?? "",
        };
  });

/** Per-artifact graph stats, storage footprint, and last ingest duration. */
export const getArtifactStats = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ArtifactInput) => ArtifactInputSchema.parse(data))
  .handler(async ({ data }): Promise<ArtifactDetailStats> => {
    const services = await getDashboardServices();
    const [stats, storageBytes, latestJob] = await Promise.all([
      unwrapOrThrow(
        services.artifactRepo.stats(data.workspaceId, data.artifactId),
      ),
      unwrapOrThrow(
        services.artifactRepo.storageBytes(data.workspaceId, data.artifactId),
      ),
      unwrapOrThrow(
        services.ingestionJobRepo.findLatestSucceededByArtifact(
          data.workspaceId,
          data.artifactId,
        ),
      ),
    ]);
    const lastIngestionDurationMs =
      latestJob?.startedAt && latestJob.finishedAt
        ? latestJob.finishedAt.getTime() - latestJob.startedAt.getTime()
        : null;
    return { ...stats, storageBytes, lastIngestionDurationMs };
  });

/** List artifacts for a profile with optional search. */
export const listArtifacts = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ListArtifactsInput) => ListArtifactsInputSchema.parse(data))
  .handler(async ({ data }): Promise<PaginatedResult<ArtifactListItem>> => {
    const services = await getDashboardServices();
    const pagination = normalizePagination(data);
    const paged = await unwrapOrThrow(
      services.artifactRepo.listPaginated(data.workspaceId, {
        search: data.search,
        repo: data.repo,
        limit: pagination.limit,
        offset: pagination.offset,
      }),
    );
    const storageByArtifactId = await services.artifactRepo
      .storageBytesByArtifactIds(
        data.workspaceId,
        paged.items.map((row) => row.id),
      )
      .unwrapOr(new Map());
    const items = paged.items.map((row) => ({
      id: row.id,
      type: row.type,
      title: row.title,
      createdAt: row.createdAt?.toISOString() ?? "",
      storageBytes: storageByArtifactId.get(row.id) ?? 0,
    }));
    return createPaginatedResult(items, paged.total, pagination);
  });

/** Repos cloned into this workspace, each with its artifact count. */
export const listRepoGroups = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: WorkspaceScopedInput) => WorkspaceScopedSchema.parse(data))
  .handler(async ({ data }): Promise<RepoGroup[]> => {
    const services = await getDashboardServices();
    return unwrapOrThrow(
      services.artifactRepo.listRepoGroups(data.workspaceId),
    );
  });

const TreeInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  repo: z.string().optional(),
});
type TreeInput = z.infer<typeof TreeInputSchema>;

/** Artifacts (with repo/path metadata) for the tree view, optionally per repo. */
export const listArtifactTree = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: TreeInput) => TreeInputSchema.parse(data))
  .handler(async ({ data }): Promise<ArtifactTreeItem[]> => {
    const services = await getDashboardServices();
    return unwrapOrThrow(
      services.artifactRepo.listTree(data.workspaceId, {
        repo: data.repo || undefined,
      }),
    );
  });

/** Delete every artifact cloned from a repo; returns the count removed. */
export const deleteRepoArtifacts = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: RepoActionInput) => RepoActionInputSchema.parse(data))
  .handler(async ({ data }): Promise<{ deleted: number }> => {
    const services = await getDashboardServices();
    const deleted = await unwrapOrThrow(
      services.artifactRepo.deleteByRepo(data.workspaceId, data.repo),
    );
    return { deleted };
  });

/**
 * Delete a single artifact and cascade-clean its derived data (chunks,
 * embeddings, evidence via FKs) plus any entities orphaned by the removal.
 * Returns whether it existed and how many entities were swept.
 */
export const deleteArtifact = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: ArtifactInput) => ArtifactInputSchema.parse(data))
  .handler(
    async ({ data }): Promise<{ deleted: boolean; orphanEntities: number }> => {
      const services = await getDashboardServices();
      return unwrapOrThrow(
        services.artifactRepo.deleteByIdWithOrphanSweep(
          data.workspaceId,
          data.artifactId,
        ),
      );
    },
  );

/**
 * Rename / re-type an artifact without touching its body.
 *
 * Deliberately not routed through the ingestion queue: content is unchanged,
 * so there is nothing to re-chunk, re-embed or re-extract, and the generated
 * `title_tsv` keeps lexical search correct on its own.
 */
export const updateArtifactFields = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: UpdateArtifactFieldsInput) =>
    UpdateArtifactFieldsInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<{ id: string; title: string }> => {
    const services = await getDashboardServices();
    const artifact = await unwrapOrThrow(
      services.artifactRepo.patch(data.artifactId, data.workspaceId, {
        title: data.title,
        type: data.type,
      }),
    );
    return { id: artifact.id, title: artifact.title };
  });

/** Recent web-type artifacts for the dashboard ingestion sidebar. */
export const listRecentWebArtifacts = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ListRecentWebArtifactsInput) =>
    ListRecentWebArtifactsInputSchema.parse(data),
  )
  .handler(
    async ({ data }): Promise<RecentWebArtifact[]> =>
      fetchRecentWebArtifacts(data.workspaceId, data.limit),
  );
