import type { ResultAsync } from "@onrails/result";
import { tryAsync } from "@renkonos/core";
import { count, sql as drizzleSql, eq } from "drizzle-orm";
import { Repository } from "../repo-kit";
import { artifacts, chunks, embeddings, entities, relations } from "../schema";
import { truncatedInZone, workspaceTimezone } from "./workspace-timezone";

export type WorkspaceRowCounts = {
  artifacts: number;
  chunks: number;
  embeddings: number;
  entities: number;
  relations: number;
};

export type EntityTypeCount = { type: string; count: number };
/** `day` is a `YYYY-MM-DD` key in the timeline's timezone. */
export type DailyCount = { day: string; count: number };

/**
 * Per-day counts plus the frame they were cut in, so the caller filling the
 * empty days builds its axis in the same one. Keys generated in UTC against
 * buckets cut in Auckland drop a day at each end of the window.
 */
export type EntityTimeline = { timezone: string; days: DailyCount[] };

export class WorkspaceMetricsRepository extends Repository {
  getCountsForWorkspace(
    workspaceId: string,
  ): ResultAsync<WorkspaceRowCounts, Error> {
    return tryAsync(this.#fetchCountsForWorkspace(workspaceId));
  }

  async #fetchCountsForWorkspace(
    workspaceId: string,
  ): Promise<WorkspaceRowCounts> {
    const db = this.db;
    const [artifactRows, chunkRows, embeddingRows, entityRows, relationRows] =
      await Promise.all([
        db
          .select({ value: count() })
          .from(artifacts)
          .where(eq(artifacts.workspaceId, workspaceId)),
        db
          .select({ value: count() })
          .from(chunks)
          .where(eq(chunks.workspaceId, workspaceId)),
        db
          .select({ value: count() })
          .from(embeddings)
          .where(eq(embeddings.workspaceId, workspaceId)),
        db
          .select({ value: count() })
          .from(entities)
          .where(eq(entities.workspaceId, workspaceId)),
        db
          .select({ value: count() })
          .from(relations)
          .where(eq(relations.workspaceId, workspaceId)),
      ]);

    return {
      artifacts: Number(artifactRows[0]?.value),
      chunks: Number(chunkRows[0]?.value),
      embeddings: Number(embeddingRows[0]?.value),
      entities: Number(entityRows[0]?.value),
      relations: Number(relationRows[0]?.value),
    };
  }

  /** Entity counts per type, largest first — the graph's composition. */
  getEntityTypeBreakdown(
    workspaceId: string,
  ): ResultAsync<EntityTypeCount[], Error> {
    return tryAsync(
      this.db
        .select({ type: entities.type, value: count() })
        .from(entities)
        .where(eq(entities.workspaceId, workspaceId))
        .groupBy(entities.type)
        .orderBy(drizzleSql`count(*) DESC`)
        .then((rows) =>
          rows.map((r) => ({ type: r.type, count: Number(r.value) })),
        ),
    );
  }

  /**
   * Entities extracted per day over a trailing window, in the workspace's
   * timezone (issue #254). Empty days are absent here and filled in by the
   * caller, so the chart's x-axis stays continuous rather than collapsing gaps
   * between ingestion bursts.
   */
  getEntityTimeline(
    workspaceId: string,
    days: number,
  ): ResultAsync<EntityTimeline, Error> {
    return workspaceTimezone(this.db, workspaceId).andThen((timezone) =>
      tryAsync(
        this.db
          .select({
            day: drizzleSql<string>`to_char(${truncatedInZone("day", drizzleSql`${entities.createdAt}`, timezone)}, 'YYYY-MM-DD')`,
            value: count(),
          })
          .from(entities)
          .where(
            drizzleSql`${entities.workspaceId} = ${workspaceId} AND ${entities.createdAt} >= now() - make_interval(days => ${days})`,
          )
          .groupBy(drizzleSql`1`)
          .orderBy(drizzleSql`1`)
          .then((rows) => ({
            timezone,
            days: rows.map((r) => ({ day: r.day, count: Number(r.value) })),
          })),
      ),
    );
  }

  getDatabaseSizeBytes(): ResultAsync<number, Error> {
    return tryAsync(
      this.db
        .execute(
          drizzleSql`SELECT pg_database_size(current_database()) AS size`,
        )
        .then((rows) => {
          const row = rows[0] as { size?: unknown } | undefined;
          return Number(row?.size);
        }),
    );
  }
}
