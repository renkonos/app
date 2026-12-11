import { describe, expect, test } from "bun:test";
import { formatPageRange, pageRange } from "./format-page-range";

describe("formatPageRange", () => {
  test("empty total uses emptyLabel or plural default", () => {
    expect(
      formatPageRange({
        start: 0,
        end: 0,
        total: 0,
        singular: "entity",
        plural: "entities",
      }),
    ).toBe("No entities");
    expect(
      formatPageRange({
        start: 0,
        end: 0,
        total: 0,
        singular: "artifact",
        plural: "artifacts",
        emptyLabel: "No artifacts found",
      }),
    ).toBe("No artifacts found");
  });

  test("singular vs plural noun", () => {
    expect(
      formatPageRange({
        start: 1,
        end: 1,
        total: 1,
        singular: "entity",
        plural: "entities",
      }),
    ).toBe("Showing 1–1 of 1 entity");
    expect(
      formatPageRange({
        start: 1,
        end: 25,
        total: 40,
        singular: "artifact",
        plural: "artifacts",
      }),
    ).toBe("Showing 1–25 of 40 artifacts");
  });
});

describe("pageRange", () => {
  test("empty and mid-page bounds", () => {
    expect(pageRange(0, 1, 25, 0)).toEqual({ start: 0, end: 0 });
    expect(pageRange(40, 1, 25, 25)).toEqual({ start: 1, end: 25 });
    expect(pageRange(40, 2, 25, 15)).toEqual({ start: 26, end: 40 });
  });
});
