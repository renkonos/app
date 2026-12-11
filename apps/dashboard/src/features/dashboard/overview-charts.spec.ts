import { describe, expect, it } from "bun:test";
import { fillTimelineDays } from "~/server/db/workspace-shape";
import { foldEntityTypes } from "./entity-composition-chart";

describe("fillTimelineDays", () => {
  const today = new Date("2026-01-10T12:00:00.000Z");

  it("emits one entry per day, oldest first, ending today", () => {
    const days = fillTimelineDays([], 5, today);

    expect(days.map((d) => d.day)).toEqual([
      "2026-01-06",
      "2026-01-07",
      "2026-01-08",
      "2026-01-09",
      "2026-01-10",
    ]);
  });

  it("keeps gaps between bursts as zero days rather than collapsing them", () => {
    const days = fillTimelineDays(
      [
        { day: "2026-01-06", count: 40 },
        { day: "2026-01-10", count: 7 },
      ],
      5,
      today,
    );

    expect(days.map((d) => d.count)).toEqual([40, 0, 0, 0, 7]);
  });

  it("ends on the workspace's local day, matching the bucket keys", () => {
    // 01:00 on the 11th in Auckland (NZDT, UTC+13) is still the 10th in UTC;
    // the axis has to end where `date_trunc(… AT TIME ZONE 'Pacific/Auckland')`
    // put that day's entities, or the newest bar reads as empty.
    const at = new Date("2026-01-10T12:00:00.000Z");
    const days = fillTimelineDays(
      [{ day: "2026-01-11", count: 4 }],
      3,
      at,
      "Pacific/Auckland",
    );

    expect(days).toEqual([
      { day: "2026-01-09", count: 0 },
      { day: "2026-01-10", count: 0 },
      { day: "2026-01-11", count: 4 },
    ]);
  });

  it("steps calendar days, not 24-hour spans, across a DST boundary", () => {
    // Auckland leaves DST at 03:00 on 2026-04-05, making that local day 25
    // hours long. Subtracting fixed spans would emit the 4th twice.
    const days = fillTimelineDays(
      [],
      3,
      new Date("2026-04-05T12:00:00.000Z"),
      "Pacific/Auckland",
    );

    expect(days.map((d) => d.day)).toEqual([
      "2026-04-04",
      "2026-04-05",
      "2026-04-06",
    ]);
  });
});

describe("foldEntityTypes", () => {
  const types = [
    { type: "a", count: 10 },
    { type: "b", count: 8 },
    { type: "c", count: 3 },
    { type: "d", count: 2 },
  ];

  it("passes short lists through untouched", () => {
    expect(foldEntityTypes(types, 6)).toEqual(types);
  });

  it("folds the tail into a single Other row", () => {
    expect(foldEntityTypes(types, 2)).toEqual([
      { type: "a", count: 10 },
      { type: "b", count: 8 },
      { type: "Other", count: 5 },
    ]);
  });
});
