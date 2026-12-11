import { ResultAsync } from "@onrails/result";
import { tryAsync, type WorkspaceDrift } from "@renkonos/core";
import { aliasedTable, and, desc, eq, gte, sql } from "drizzle-orm";
import { Repository } from "../repo-kit";
import { artifacts, entities, relations } from "../schema";

/** Default cap on items returned per collection. */
const DEFAULT_DRIFT_LIMIT = 20;

type DriftOptions = { limit?: number };

/**
 * Reports what changed in a workspace since a timestamp — artifacts,
 * entities, and relations created on/after `since`, newest first. Each
 * collection is one indexed query (`(workspace_id, created_at DESC)`)
 * with `count(*) OVER()` so the full total rides along with the capped
 * sample — no second count round trip, no N+1. The three collections
 * run concurrently.
 *
 * Single source of truth for both the `workspace_drift` tool and the
 * dashboard activity feed (which passes `since = epoch` for "recent N").
 */
export class WorkspaceDriftRepository extends Repository {
  since(
    workspaceId: string,
    since: Date,
    options: DriftOptions = {},
  ): ResultAsync<WorkspaceDrift, Error> {
    const limit = options.limit ?? DEFAULT_DRIFT_LIMIT;
    return ResultAsync.combineTupleParallel([
      this.#artifacts(workspaceId, since, limit),
      this.#entities(workspaceId, since, limit),
      this.#relations(workspaceId, since, limit),
    ] as const).map(([artifactDrift, entityDrift, relationDrift]) => ({
      since: since.toISOString(),
      artifacts: artifactDrift,
      entities: entityDrift,
      relations: relationDrift,
    }));
  }

  #artifacts(workspaceId: string, since: Date, limit: number) {
    return tryAsync(
      this.db
        .select({
          id: artifacts.id,
          title: artifacts.title,
          type: artifacts.type,
          createdAt: artifacts.createdAt,
          total: sql<number>`count(*) over()`.mapWith(Number),
        })
        .from(artifacts)
        .where(
          and(
            eq(artifacts.workspaceId, workspaceId),
            gte(artifacts.createdAt, since),
          ),
        )
        .orderBy(desc(artifacts.createdAt))
        .limit(limit),
    ).map((rows) => ({
      total: rows[0]?.total ?? 0,
      items: rows.map(({ id, title, type, createdAt }) => ({
        id,
        title,
        type,
        createdAt: createdAt.toISOString(),
      })),
    }));
  }

  #entities(workspaceId: string, since: Date, limit: number) {
    return tryAsync(
      this.db
        .select({
          id: entities.id,
          name: entities.name,
          type: entities.type,
          createdAt: entities.createdAt,
          total: sql<number>`count(*) over()`.mapWith(Number),
        })
        .from(entities)
        .where(
          and(
            eq(entities.workspaceId, workspaceId),
            gte(entities.createdAt, since),
          ),
        )
        .orderBy(desc(entities.createdAt))
        .limit(limit),
    ).map((rows) => ({
      total: rows[0]?.total ?? 0,
      items: rows.map(({ id, name, type, createdAt }) => ({
        id,
        name,
        type,
        createdAt: createdAt.toISOString(),
      })),
    }));
  }

  #relations(workspaceId: string, since: Date, limit: number) {
    const fromEntity = aliasedTable(entities, "drift_from");
    const toEntity = aliasedTable(entities, "drift_to");
    return tryAsync(
      this.db
        .select({
          id: relations.id,
          type: relations.type,
          fromId: relations.fromId,
          toId: relations.toId,
          fromName: fromEntity.name,
          toName: toEntity.name,
          createdAt: relations.createdAt,
          total: sql<number>`count(*) over()`.mapWith(Number),
        })
        .from(relations)
        .leftJoin(fromEntity, eq(fromEntity.id, relations.fromId))
        .leftJoin(toEntity, eq(toEntity.id, relations.toId))
        .where(
          and(
            eq(relations.workspaceId, workspaceId),
            gte(relations.createdAt, since),
          ),
        )
        .orderBy(desc(relations.createdAt))
        .limit(limit),
    ).map((rows) => ({
      total: rows[0]?.total ?? 0,
      items: rows.map(({ total: _total, createdAt, ...rest }) => ({
        ...rest,
        createdAt: createdAt.toISOString(),
      })),
    }));
  }
}
