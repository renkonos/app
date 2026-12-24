import { expect, test } from "bun:test";
import type { Viewer } from "~/lib/viewer";
import { groupByAge, shortAge } from "./conversation-groups";

const viewer: Viewer = {
  locale: "en-US",
  timeZone: "Pacific/Auckland",
  now: Date.parse("2026-12-24T01:00:00Z"),
};
const at = (iso: string) => ({ updatedAt: new Date(iso) });

test("groups follow the viewer's calendar day, not the UTC day", () => {
  // 23:30 UTC on the 22nd is already the 23rd in Auckland, thus yesterday.
  const groups = groupByAge(
    [
      at("2026-12-23T12:00:00Z"),
      at("2026-12-22T23:30:00Z"),
      at("2026-12-18T00:00:00Z"),
      at("2026-12-01T00:00:00Z"),
      at("2026-06-01T00:00:00Z"),
    ],
    viewer,
  );
  expect(groups.map(({ label, items }) => [label, items.length])).toEqual([
    ["Today", 1],
    ["Yesterday", 1],
    ["Previous 7 days", 1],
    ["Previous 30 days", 1],
    ["Older", 1],
  ]);
});

test.each([
  ["2026-12-24T00:59:30Z", "now"],
  ["2026-12-24T00:48:00Z", "12m"],
  ["2026-12-23T20:00:00Z", "5h"],
  ["2026-12-21T00:00:00Z", "3d"],
  ["2026-12-10T00:00:00Z", "Dec 10"],
])("the age of %s is %s", (iso, expected) => {
  expect(shortAge(new Date(iso), viewer)).toBe(expected);
});
