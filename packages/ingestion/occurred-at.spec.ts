import { describe, expect, it } from "bun:test";
import {
  parseEventDate,
  parseFrontmatterDate,
  resolveOccurredAt,
} from "./occurred-at";

const iso = (d: Date | null) => d?.toISOString() ?? null;

describe("parseEventDate", () => {
  it("reads a bare calendar date as UTC midnight, not local midnight", () => {
    expect(iso(parseEventDate("2019-03-04"))).toBe("2019-03-04T00:00:00.000Z");
  });

  it("accepts a full ISO instant and strips surrounding quotes", () => {
    expect(iso(parseEventDate('"2019-03-04T09:30:00Z"'))).toBe(
      "2019-03-04T09:30:00.000Z",
    );
  });

  it.each([
    ["unparseable text", "sometime last spring"],
    ["a bare number a Date would read as year 1", "1"],
    ["the empty string", "   "],
    ["a date past the skew allowance", "2999-01-01"],
  ])("rejects %s", (_label, value) => {
    expect(parseEventDate(value)).toBeNull();
  });
});

describe("parseFrontmatterDate", () => {
  it("reads date, created or published from the leading block", () => {
    for (const key of ["date", "created", "published"]) {
      const content = `---\ntitle: Notes\n${key}: 2019-03-04\n---\n\nbody`;
      expect(iso(parseFrontmatterDate(content))).toBe(
        "2019-03-04T00:00:00.000Z",
      );
    }
  });

  it("ignores a frontmatter-looking block that isn't at the top", () => {
    expect(
      parseFrontmatterDate("intro\n\n---\ndate: 2019-03-04\n---"),
    ).toBeNull();
  });

  it("skips a date key whose value doesn't parse", () => {
    expect(parseFrontmatterDate("---\ndate: whenever\n---\nbody")).toBeNull();
  });

  it("returns null for content with no frontmatter at all", () => {
    expect(parseFrontmatterDate("# Just a heading\n")).toBeNull();
  });
});

describe("resolveOccurredAt", () => {
  const march2019 = new Date("2019-03-04T00:00:00.000Z");
  const frontmatter2019 = "---\ndate: 2019-03-04\n---\nbody";

  it("finds nothing when there is no signal", () => {
    expect(resolveOccurredAt({ content: "plain text" })).toEqual({
      occurredAt: null,
      occurredAtSource: null,
    });
  });

  it("reads frontmatter when the caller supplied nothing", () => {
    expect(resolveOccurredAt({ content: frontmatter2019 })).toEqual({
      occurredAt: march2019,
      occurredAtSource: "frontmatter",
    });
  });

  it("prefers an explicit caller value over frontmatter", () => {
    const explicit = new Date("2020-01-01T00:00:00.000Z");
    expect(resolveOccurredAt({ explicit, content: frontmatter2019 })).toEqual({
      occurredAt: explicit,
      occurredAtSource: "explicit",
    });
  });

  it.each(["git_author", "http_published", "file_mtime"] as const)(
    "lets frontmatter beat the weaker %s signal",
    (source) => {
      expect(
        resolveOccurredAt({
          explicit: new Date("2026-01-01T00:00:00.000Z"),
          explicitSource: source,
          content: frontmatter2019,
        }),
      ).toEqual({ occurredAt: march2019, occurredAtSource: "frontmatter" });
    },
  );

  it("keeps a weaker signal when there is no frontmatter to beat it", () => {
    const mtime = new Date("2021-06-01T00:00:00.000Z");
    expect(
      resolveOccurredAt({
        explicit: mtime,
        explicitSource: "file_mtime",
        content: "no frontmatter here",
      }),
    ).toEqual({ occurredAt: mtime, occurredAtSource: "file_mtime" });
  });

  it("discards an implausible explicit value rather than storing it", () => {
    expect(
      resolveOccurredAt({
        explicit: new Date("1723-01-01T00:00:00.000Z"),
        explicitSource: "file_mtime",
      }),
    ).toEqual({ occurredAt: null, occurredAtSource: null });
  });
});
