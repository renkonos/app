import { errAsync, okAsync, type ResultAsync } from "@onrails/result";
import {
  DEFAULT_WORKSPACE_TIMEZONE,
  isWorkspaceTimezoneShape,
  tryAsync,
} from "@renkonos/core";
import { eq, sql } from "drizzle-orm";
import type { Db } from "../repo-kit";
import { workspaces } from "../schema";

/**
 * The workspace's bucketing frame, or UTC when the row is gone — a read scoped
 * to a missing workspace is empty either way, and failing here would turn that
 * into an error it never used to be.
 *
 * Shared by every repository that truncates a time bucket, so two charts of
 * the same workspace can't disagree about where a day starts.
 */
export const workspaceTimezone = (
  db: Db,
  workspaceId: string,
): ResultAsync<string, Error> =>
  tryAsync(
    db
      .select({ timezone: workspaces.timezone })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1)
      .then((rows) => rows[0]?.timezone ?? DEFAULT_WORKSPACE_TIMEZONE),
  ).andThen((timezone) =>
    isWorkspaceTimezoneShape(timezone)
      ? okAsync(timezone)
      : errAsync(
          new Error(
            `workspace ${workspaceId} has an unusable timezone: ${timezone}`,
          ),
        ),
  );

/**
 * `date_trunc(unit, <ts> AT TIME ZONE <zone>)` with the zone as SQL text.
 *
 * It cannot be a bound parameter: the copies of a bucketing expression in
 * SELECT and GROUP BY have to be the same node to Postgres or the query fails
 * to group (42803), and two placeholders are two nodes. So the value has to be
 * known-good — `WorkspaceRepository` checks it against `pg_timezone_names` on
 * write, and this re-checks the shape rather than trusting that at a distance.
 */
export const truncatedInZone = (
  unit: "day" | "week" | "month",
  at: ReturnType<typeof sql>,
  timezone: string,
) =>
  sql`date_trunc('${sql.raw(unit)}', ${at} AT TIME ZONE '${sql.raw(assertZoneName(timezone))}')`;

const assertZoneName = (timezone: string): string => {
  if (!isWorkspaceTimezoneShape(timezone)) {
    throw new Error(`refusing to interpolate timezone: ${timezone}`);
  }
  return timezone;
};
