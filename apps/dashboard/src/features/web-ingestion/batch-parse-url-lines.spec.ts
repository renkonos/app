import { describe, expect, test } from "bun:test";
import { parseUrlLines } from "./batch-parse-url-lines";

describe("parseUrlLines", () => {
  test("splits on newlines, trims, and drops blanks", () => {
    expect(parseUrlLines("  https://a.test \n\n https://b.test \n")).toEqual([
      "https://a.test",
      "https://b.test",
    ]);
  });

  test("also splits comma/space-separated and dedupes", () => {
    expect(
      parseUrlLines("https://a.test, https://a.test https://c.test"),
    ).toEqual(["https://a.test", "https://c.test"]);
  });

  test("empty input yields no urls", () => {
    expect(parseUrlLines("   \n  ")).toEqual([]);
  });
});
