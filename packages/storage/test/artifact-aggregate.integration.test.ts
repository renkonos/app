import { afterAll, beforeAll, expect, test } from "bun:test";
import { ArtifactSchema, isOk } from "@renkonos/core";
import { ArtifactRepository } from "../repositories/artifact";
import { WorkspaceRepository } from "../repositories/workspace";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const repo = new ArtifactRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

const seed = async (workspaceId: string) => {
  const rows: [string, string][] = [
    ["note", "2026-03-01T10:00:00.000Z"],
    ["note", "2026-03-01T22:00:00.000Z"],
    ["note", "2026-03-04T10:00:00.000Z"],
    ["web_page", "2026-04-02T10:00:00.000Z"],
    ["web_page", "2026-04-02T11:00:00.000Z"],
    ["journal", "2025-12-31T10:00:00.000Z"],
  ];
  for (const [type, createdAt] of rows) {
    const result = await repo.create(
      ArtifactSchema.parse({
        workspaceId,
        type,
        title: `${type} ${createdAt}`,
        content: "x",
        contentHash: `hash-${type}-${createdAt}`,
        createdAt: new Date(createdAt),
      }),
    );
    if (!isOk(result)) throw result.error;
  }
};

test("aggregate groups by type with an exact filter-wide total", async () => {
  const workspaceId = await createTestWorkspace("artifact-aggregate-type");
  await seed(workspaceId);

  const result = await repo.aggregate(workspaceId, "type");
  expect(isOk(result)).toBe(true);
  if (!isOk(result)) return;

  // Most common first.
  expect(result.value.groups).toEqual([
    { key: "note", count: 3 },
    { key: "web_page", count: 2 },
    { key: "journal", count: 1 },
  ]);
  expect(result.value.total).toBe(6);
  expect(result.value.truncated).toBe(false);
});

test("aggregate buckets by UTC day/month and honours since/until/types", async () => {
  const workspaceId = await createTestWorkspace("artifact-aggregate-time");
  await seed(workspaceId);

  const byDay = await repo.aggregate(workspaceId, "createdAt:day", {
    since: new Date("2026-03-01T00:00:00.000Z"),
    until: new Date("2026-04-01T00:00:00.000Z"),
  });
  expect(isOk(byDay)).toBe(true);
  if (!isOk(byDay)) return;
  // Newest bucket first; both March 1st artifacts land in one UTC day.
  expect(byDay.value.groups).toEqual([
    { key: "2026-03-04", count: 1 },
    { key: "2026-03-01", count: 2 },
  ]);
  expect(byDay.value.total).toBe(3);

  // Weeks start Monday (Postgres `date_trunc('week', …)`), so the Sunday
  // 2026-03-01 pair buckets into the week before the 2026-03-04 one.
  const byWeek = await repo.aggregate(workspaceId, "createdAt:week", {
    since: new Date("2026-03-01T00:00:00.000Z"),
    until: new Date("2026-04-01T00:00:00.000Z"),
  });
  expect(isOk(byWeek)).toBe(true);
  if (!isOk(byWeek)) return;
  expect(byWeek.value.groups).toEqual([
    { key: "2026-03-02", count: 1 },
    { key: "2026-02-23", count: 2 },
  ]);

  const byMonth = await repo.aggregate(workspaceId, "createdAt:month", {
    types: ["note", "web_page"],
  });
  expect(isOk(byMonth)).toBe(true);
  if (!isOk(byMonth)) return;
  expect(byMonth.value.groups).toEqual([
    { key: "2026-04", count: 2 },
    { key: "2026-03", count: 3 },
  ]);
  expect(byMonth.value.total).toBe(5);
});

test("buckets on the workspace's timezone, not UTC (issue #254)", async () => {
  const workspaceId = await createTestWorkspace("artifact-aggregate-tz");
  const workspaceRepo = new WorkspaceRepository();
  await seed(workspaceId);

  // 2026-03-01T22:00Z is 2026-03-02 11:00 in Auckland (NZDT, UTC+13), so
  // switching the frame moves it out of the March 1st bucket. The pair that
  // read as "2 notes on the 1st" in UTC is really one note on each day.
  const utc = await repo.aggregate(workspaceId, "createdAt:day", {
    since: new Date("2026-03-01T00:00:00.000Z"),
    until: new Date("2026-03-03T00:00:00.000Z"),
  });
  expect(isOk(utc)).toBe(true);
  if (!isOk(utc)) return;
  expect(utc.value.groups).toEqual([{ key: "2026-03-01", count: 2 }]);
  expect(utc.value.timezone).toBe("UTC");

  const set = await workspaceRepo.patch({
    workspaceId,
    timezone: "Pacific/Auckland",
  });
  expect(isOk(set)).toBe(true);

  const local = await repo.aggregate(workspaceId, "createdAt:day", {
    since: new Date("2026-03-01T00:00:00.000Z"),
    until: new Date("2026-03-03T00:00:00.000Z"),
  });
  expect(isOk(local)).toBe(true);
  if (!isOk(local)) return;
  expect(local.value.groups).toEqual([
    { key: "2026-03-02", count: 1 },
    { key: "2026-03-01", count: 1 },
  ]);
  // The window itself is unchanged — the same 2 artifacts, re-cut.
  expect(local.value.total).toBe(2);
  // A bucket set says which frame it is in rather than leaving it implied.
  expect(local.value.timezone).toBe("Pacific/Auckland");

  // `type` has no time axis, so it reports no frame at all.
  const byType = await repo.aggregate(workspaceId, "type");
  expect(isOk(byType)).toBe(true);
  if (!isOk(byType)) return;
  expect(byType.value.timezone).toBeUndefined();
});

test("a timezone Postgres doesn't know never reaches the column", async () => {
  const workspaceId = await createTestWorkspace("artifact-aggregate-tz-bad");
  const result = await new WorkspaceRepository().patch({
    workspaceId,
    timezone: "Mars/Olympus_Mons",
  });
  expect(isOk(result)).toBe(false);
  if (isOk(result)) return;
  expect(result.error.message).toContain("unknown timezone");
});

/**
 * Event-time seed (issue #250): everything ingested "today", one artifact
 * carrying a 2019 event date, one carrying none.
 */
const seedOccurred = async (workspaceId: string) => {
  const rows: [string, string, string | null][] = [
    ["journal", "2026-03-01T10:00:00.000Z", "2019-05-02T00:00:00.000Z"],
    ["journal", "2026-03-01T11:00:00.000Z", "2019-06-02T00:00:00.000Z"],
    ["note", "2026-03-01T12:00:00.000Z", null],
  ];
  for (const [type, createdAt, occurredAt] of rows) {
    const result = await repo.create(
      ArtifactSchema.parse({
        workspaceId,
        type,
        title: `${type} ${createdAt}`,
        content: "x",
        contentHash: `hash-occurred-${type}-${createdAt}`,
        createdAt: new Date(createdAt),
        occurredAt: occurredAt ? new Date(occurredAt) : null,
        occurredAtSource: occurredAt ? "frontmatter" : null,
      }),
    );
    if (!isOk(result)) throw result.error;
  }
};

test("occurredAt:month buckets a 2019 import under 2019, not its ingest month", async () => {
  const workspaceId = await createTestWorkspace("artifact-aggregate-occurred");
  await seedOccurred(workspaceId);

  const byEvent = await repo.aggregate(workspaceId, "occurredAt:month");
  expect(isOk(byEvent)).toBe(true);
  if (!isOk(byEvent)) return;
  // The undated note coalesces to its ingest month rather than vanishing.
  expect(byEvent.value.groups).toEqual([
    { key: "2026-03", count: 1 },
    { key: "2019-06", count: 1 },
    { key: "2019-05", count: 1 },
  ]);

  const byIngest = await repo.aggregate(workspaceId, "createdAt:month");
  expect(isOk(byIngest)).toBe(true);
  if (!isOk(byIngest)) return;
  expect(byIngest.value.groups).toEqual([{ key: "2026-03", count: 3 }]);
});

test("an occurredAt grouping moves since/until onto event time by default", async () => {
  const workspaceId = await createTestWorkspace(
    "artifact-aggregate-occurred-window",
  );
  await seedOccurred(workspaceId);

  const in2019 = await repo.aggregate(workspaceId, "occurredAt:month", {
    since: new Date("2019-01-01T00:00:00.000Z"),
    until: new Date("2020-01-01T00:00:00.000Z"),
  });
  expect(isOk(in2019)).toBe(true);
  if (!isOk(in2019)) return;
  expect(in2019.value.total).toBe(2);

  // Explicit timeField still wins: the same bounds on ingest time match none
  // of these rows, all of which were ingested in 2026.
  const onIngest = await repo.aggregate(workspaceId, "occurredAt:month", {
    since: new Date("2019-01-01T00:00:00.000Z"),
    until: new Date("2020-01-01T00:00:00.000Z"),
    timeField: "ingested",
  });
  expect(isOk(onIngest)).toBe(true);
  if (!isOk(onIngest)) return;
  expect(onIngest.value.total).toBe(0);
});

test("listWindow with timeField occurred windows and sorts on event time", async () => {
  const workspaceId = await createTestWorkspace("artifact-window-occurred");
  await seedOccurred(workspaceId);

  const events = await repo.listWindow(workspaceId, {
    since: new Date("2019-01-01T00:00:00.000Z"),
    until: new Date("2020-01-01T00:00:00.000Z"),
    timeField: "occurred",
    limit: 100,
  });
  expect(isOk(events)).toBe(true);
  if (!isOk(events)) return;
  expect(events.value.total).toBe(2);
  // Newest event first, and the event date rides along on the row.
  expect(events.value.items[0]?.occurredAt?.toISOString()).toBe(
    "2019-06-02T00:00:00.000Z",
  );

  // Default (ingested) is unchanged: the same call without timeField sees
  // nothing in 2019, because nothing was ingested then.
  const ingested = await repo.listWindow(workspaceId, {
    since: new Date("2019-01-01T00:00:00.000Z"),
    until: new Date("2020-01-01T00:00:00.000Z"),
    limit: 100,
  });
  expect(isOk(ingested)).toBe(true);
  if (!isOk(ingested)) return;
  expect(ingested.value.total).toBe(0);
});

test("aggregate returns an empty result rather than failing on no matches", async () => {
  const workspaceId = await createTestWorkspace("artifact-aggregate-empty");
  await seed(workspaceId);

  const result = await repo.aggregate(workspaceId, "type", {
    types: ["nonexistent"],
  });
  expect(isOk(result)).toBe(true);
  if (!isOk(result)) return;
  expect(result.value).toEqual({ groups: [], total: 0, truncated: false });
});

test("listWindow returns one bounded page plus the filter-wide total", async () => {
  const workspaceId = await createTestWorkspace("artifact-window");
  await seed(workspaceId);

  const full = await repo.listWindow(workspaceId, {
    since: new Date("2026-01-01T00:00:00.000Z"),
    limit: 100,
  });
  expect(isOk(full)).toBe(true);
  if (!isOk(full)) return;
  expect(full.value.items).toHaveLength(5);
  expect(full.value.total).toBe(5);
  // Newest first.
  expect(full.value.items[0]?.type).toBe("web_page");

  // The total must stay filter-wide when the limit clips the rows — that's
  // what tells a caller the window dropped something.
  const clipped = await repo.listWindow(workspaceId, {
    since: new Date("2026-01-01T00:00:00.000Z"),
    limit: 2,
  });
  expect(isOk(clipped)).toBe(true);
  if (!isOk(clipped)) return;
  expect(clipped.value.items).toHaveLength(2);
  expect(clipped.value.total).toBe(5);
});

test("listWindow's until bound is exclusive and search filters titles", async () => {
  const workspaceId = await createTestWorkspace("artifact-window-bounds");
  await seed(workspaceId);

  const result = await repo.listWindow(workspaceId, {
    until: new Date("2026-03-01T22:00:00.000Z"),
    limit: 100,
  });
  expect(isOk(result)).toBe(true);
  if (!isOk(result)) return;
  // The 22:00 artifact is excluded by the exclusive bound; 10:00 and the
  // December journal remain.
  expect(result.value.total).toBe(2);

  const searched = await repo.listWindow(workspaceId, {
    search: "journal",
    limit: 100,
  });
  expect(isOk(searched)).toBe(true);
  if (!isOk(searched)) return;
  expect(searched.value.total).toBe(1);
});
