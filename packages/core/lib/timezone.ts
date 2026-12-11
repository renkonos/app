import { DEFAULT_WORKSPACE_TIMEZONE } from "../domain/workspace";

/**
 * A zone name `Intl` won't accept is a stale row or a skew between Postgres'
 * tz database and the runtime's — not something worth failing a read over, so
 * callers get UTC and carry on. Writes are gated separately, against
 * `pg_timezone_names`, where a typo can still be reported to whoever made it.
 */
export function resolveIntlTimeZone(timezone: string | undefined): string {
  if (!timezone) return DEFAULT_WORKSPACE_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return timezone;
  } catch {
    return DEFAULT_WORKSPACE_TIMEZONE;
  }
}

/**
 * The `YYYY-MM-DD` calendar day an instant falls on in `timezone`.
 *
 * Matches what Postgres `date_trunc('day', ts AT TIME ZONE <zone>)` produces
 * for the same instant, so keys computed here line up with keys computed in
 * SQL — which is the whole point: a timeline whose axis is built in one frame
 * and whose buckets are cut in another silently drops a day at the edge.
 */
export const zonedCalendarDay = (date: Date, timezone: string): string =>
  new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: resolveIntlTimeZone(timezone),
  }).format(date);
