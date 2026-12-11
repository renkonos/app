import type { ResultAsync } from "@onrails/result";
import {
  type InferenceEventPhase,
  type IngestionJobEvent,
  IngestionJobEventSchema,
  tryAsync,
} from "@renkonos/core";
import { and, desc, eq, sql } from "drizzle-orm";
import { Repository, withValidated } from "../repo-kit";
import { ingestionJobEvents } from "../schema";

type Row = typeof ingestionJobEvents.$inferSelect;

const rowToEvent = (row: Row): IngestionJobEvent =>
  IngestionJobEventSchema.parse(row);

export type InsertIngestionJobEventInput = Omit<
  IngestionJobEvent,
  "id" | "createdAt"
> & {
  id?: string;
};

export type PhaseDurationSummary = {
  phase: InferenceEventPhase;
  count: number;
  totalDurationMs: number;
  maxDurationMs: number;
  failedCount: number;
};

export class IngestionJobEventRepository extends Repository {
  insert(event: InsertIngestionJobEventInput): ResultAsync<void, Error> {
    const id = event.id ?? crypto.randomUUID();
    return withValidated(
      () =>
        IngestionJobEventSchema.parse({
          ...event,
          id,
          createdAt: new Date(),
        }),
      (row) =>
        tryAsync(
          this.db
            .insert(ingestionJobEvents)
            .values(row)
            .then(() => undefined),
        ),
    );
  }

  listByJobId(
    jobId: string,
    workspaceId: string,
    limit = 500,
  ): ResultAsync<IngestionJobEvent[], Error> {
    return tryAsync(
      this.db
        .select()
        .from(ingestionJobEvents)
        .where(
          and(
            eq(ingestionJobEvents.jobId, jobId),
            eq(ingestionJobEvents.workspaceId, workspaceId),
          ),
        )
        .orderBy(desc(ingestionJobEvents.createdAt))
        .limit(limit)
        .then((rows) => rows.map(rowToEvent)),
    );
  }

  summarizePhaseDurations(
    jobId: string,
    workspaceId: string,
  ): ResultAsync<PhaseDurationSummary[], Error> {
    return tryAsync(
      this.db
        .execute(
          sql`
            SELECT
              ${ingestionJobEvents.phase} AS phase,
              COUNT(*)::int AS count,
              COALESCE(SUM(${ingestionJobEvents.durationMs}), 0)::int AS total_duration_ms,
              COALESCE(MAX(${ingestionJobEvents.durationMs}), 0)::int AS max_duration_ms,
              COUNT(*) FILTER (WHERE ${ingestionJobEvents.status} = 'failed')::int AS failed_count
            FROM ${ingestionJobEvents}
            WHERE ${ingestionJobEvents.jobId} = ${jobId}
              AND ${ingestionJobEvents.workspaceId} = ${workspaceId}
              AND ${ingestionJobEvents.status} IN ('succeeded', 'failed', 'timeout')
            GROUP BY ${ingestionJobEvents.phase}
          `,
        )
        .then((rows) =>
          Array.from(rows as Iterable<Record<string, unknown>>).map((row) => ({
            phase: String(row.phase) as InferenceEventPhase,
            count: Number(row.count ?? 0),
            totalDurationMs: Number(row.total_duration_ms ?? 0),
            maxDurationMs: Number(row.max_duration_ms ?? 0),
            failedCount: Number(row.failed_count ?? 0),
          })),
        ),
    );
  }
}
