import { describe, expect, test } from "bun:test";
import {
  dropAt,
  movedView,
  type Placement,
  parseLayout,
  shownOn,
} from "./placement.internal";

const spec = {
  ids: ["conversations", "context", "inspector"] as const,
  defaults: {
    primary: ["conversations"],
    secondary: ["context", "inspector"],
  } satisfies Placement<"conversations" | "context" | "inspector">,
};

describe("placement", () => {
  test("parseLayout returns defaults on null or invalid JSON", () => {
    expect(parseLayout(null, spec)).toEqual({
      placement: spec.defaults,
      collapsed: [],
    });
    expect(parseLayout("{not-json", spec)).toEqual({
      placement: spec.defaults,
      collapsed: [],
    });
  });

  test("parseLayout repairs unknown ids, duplicates, and missing views", () => {
    const raw = JSON.stringify({
      primary: ["context", "unknown", "context"],
      secondary: [],
      collapsed: ["inspector", "ghost"],
    });
    expect(parseLayout(raw, spec)).toEqual({
      placement: {
        primary: ["context", "conversations"],
        secondary: ["inspector"],
      },
      collapsed: ["inspector"],
    });
  });

  test("movedView moves views across sides and reorders within a side", () => {
    const moved = movedView(spec.defaults, "conversations", "secondary", 1);
    expect(moved).toEqual({
      primary: [],
      secondary: ["context", "conversations", "inspector"],
    });
    const noop = movedView(moved, "conversations", "secondary", 1);
    expect(noop).toBe(moved);
  });

  test("dropAt computes drop edge within and across sides", () => {
    expect(dropAt(spec.defaults, "context", "inspector", false)).toEqual({
      side: "secondary",
      index: 1,
      after: true,
    });
    expect(dropAt(spec.defaults, "conversations", "primary", false)).toEqual({
      side: "primary",
      index: Number.POSITIVE_INFINITY,
      after: true,
    });
  });

  test("shownOn merges secondary into primary when single-sidebar mode is active", () => {
    const visible = shownOn(spec.defaults, (id) => id !== "context", true);
    expect(visible).toEqual({
      primary: ["conversations", "inspector"],
      secondary: [],
    });
  });
});
