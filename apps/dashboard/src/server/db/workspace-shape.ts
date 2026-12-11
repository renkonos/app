import type { ResultAsync } from "@onrails/result";
import { DEFAULT_WORKSPACE_TIMEZONE, zonedCalendarDay } from "@renkonos/core";
import {
  type DailyCount,
  type EntityTypeCount,
  WorkspaceMetricsRepository,
} from "@renkonos/storage";

export type WorkspaceShape = {
  entityTypes: EntityTypeCount[];
  entityTimeline: DailyCount[];
};

/** Trailing window for the extraction timeline. */
export const TIMELINE_DAYS = 30;

/**
 * Widens a sparse per-day result to one entry per day in the window. Ingestion
 * is bursty — without this, two bursts a fortnight apart would render as
 * adjacent bars and read as continuous activity.
 *
 * The axis is built in the same timezone the buckets were cut in, and walked
 * as calendar arithmetic on a UTC proxy rather than by subtracting 24 hours
 * from a real instant: stepping instants repeats or skips a day across a DST
 * boundary, which is exactly the window this chart covers twice a year.
 */
export function fillTimelineDays(
  rows: DailyCount[],
  days: number,
  today = new Date(),
  timezone: string = DEFAULT_WORKSPACE_TIMEZONE,
): DailyCount[] {
  const counts = new Map(rows.map((r) => [r.day, r.count]));
  const [year, month, day] = zonedCalendarDay(today, timezone)
    .split("-")
    .map(Number);
  const cursor = Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1);
  const out: DailyCount[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const at = new Date(cursor);
    at.setUTCDate(at.getUTCDate() - i);
    const key = at.toISOString().slice(0, 10);
    out.push({ day: key, count: counts.get(key) ?? 0 });
  }
  return out;
}

export function getWorkspaceShapeData(
  workspaceId: string,
): ResultAsync<WorkspaceShape, Error> {
  const repo = new WorkspaceMetricsRepository();
  return repo.getEntityTypeBreakdown(workspaceId).andThen((entityTypes) =>
    repo.getEntityTimeline(workspaceId, TIMELINE_DAYS).map((timeline) => ({
      entityTypes,
      entityTimeline: fillTimelineDays(
        timeline.days,
        TIMELINE_DAYS,
        new Date(),
        timeline.timezone,
      ),
    })),
  );
}
