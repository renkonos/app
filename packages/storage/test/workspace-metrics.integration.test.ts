import { afterAll, beforeAll, expect, test } from "bun:test";
import { EntitySchema, isOk, zonedCalendarDay } from "@renkonos/core";
import { getSql } from "../index";
import { EntityRepository } from "../repositories/entity";
import { WorkspaceRepository } from "../repositories/workspace";
import { WorkspaceMetricsRepository } from "../repositories/workspace-metrics";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const metrics = new WorkspaceMetricsRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

/**
 * `entities.createdAt` is set by the column default, so the row is written
 * first and back-dated after — the timeline only reads that column.
 */
const seedEntityAt = async (workspaceId: string, at: Date): Promise<void> => {
  const id = crypto.randomUUID();
  const created = await new EntityRepository().upsert(
    EntitySchema.parse({ id, workspaceId, name: `entity-${id}` }),
  );
  if (!isOk(created)) throw created.error;
  const sql = getSql();
  await sql`UPDATE entities SET created_at = ${at.toISOString()}::timestamptz WHERE id = ${id}`;
};

/**
 * Kiritimati is UTC+14, so for ten hours of every UTC day the local calendar
 * date is already tomorrow — which is precisely when a UTC-bucketed timeline
 * files a day's work under the wrong bar.
 */
const FAR_EAST = "Pacific/Kiritimati";

test("the entity timeline buckets on the workspace's timezone (issue #254)", async () => {
  const workspaceId = await createTestWorkspace("workspace-metrics-tz");
  // Yesterday at noon UTC: inside the window whatever time the suite runs,
  // and late enough in the UTC day that Kiritimati is already on the next one
  // — so the two frames disagree by construction rather than by luck.
  const at = new Date(Date.now() - 24 * 60 * 60 * 1000);
  at.setUTCHours(12, 0, 0, 0);
  await seedEntityAt(workspaceId, at);

  const utc = await metrics.getEntityTimeline(workspaceId, 7);
  expect(isOk(utc)).toBe(true);
  if (!isOk(utc)) return;
  expect(utc.value.timezone).toBe("UTC");
  expect(utc.value.days).toEqual([
    { day: at.toISOString().slice(0, 10), count: 1 },
  ]);

  const set = await new WorkspaceRepository().patch({
    workspaceId,
    timezone: FAR_EAST,
  });
  expect(isOk(set)).toBe(true);

  const local = await metrics.getEntityTimeline(workspaceId, 7);
  expect(isOk(local)).toBe(true);
  if (!isOk(local)) return;
  expect(local.value.timezone).toBe(FAR_EAST);
  // Postgres and the axis builder have to agree on the key for one instant;
  // if they don't, the newest bar renders empty and a day's work disappears.
  expect(local.value.days).toEqual([
    { day: zonedCalendarDay(at, FAR_EAST), count: 1 },
  ]);
  expect(local.value.days[0]?.day).not.toBe(utc.value.days[0]?.day);
});
