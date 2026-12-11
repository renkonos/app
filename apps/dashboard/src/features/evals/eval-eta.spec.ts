import { describe, expect, test } from "bun:test";
import {
  buildEvalProgressMeta,
  deriveEvalEta,
  formatEvalProgressLine,
} from "./eval-eta";

describe("deriveEvalEta", () => {
  test("null until work has started", () => {
    expect(
      deriveEvalEta({
        elapsedMs: 10_000,
        scoredCount: 0,
        plannedTotal: 50,
      }),
    ).toBeNull();
  });

  test("linear projection from wall elapsed (same as extraction)", () => {
    // 60s elapsed, 5/50 done → 12s/q × 45 remaining = 540s
    expect(
      deriveEvalEta({
        elapsedMs: 60_000,
        scoredCount: 5,
        plannedTotal: 50,
      }),
    ).toBe(540_000);
  });

  test("null when plannedTotal unknown", () => {
    expect(
      deriveEvalEta({
        elapsedMs: 60_000,
        scoredCount: 5,
        plannedTotal: null,
      }),
    ).toBeNull();
  });
});

describe("buildEvalProgressMeta", () => {
  test("mirrors extraction meta shape", () => {
    const meta = buildEvalProgressMeta({
      elapsedMs: 60_000,
      scoredCount: 5,
      plannedTotal: 50,
    });
    expect(meta[0]).toBe("5/50 scored");
    expect(meta.some((p) => p.startsWith("avg "))).toBe(true);
    expect(meta).toContain("elapsed 1m");
    expect(meta.some((p) => p.startsWith("ETA ~"))).toBe(true);
  });

  test("Estimating… before first score", () => {
    const line = formatEvalProgressLine({
      elapsedMs: 5_000,
      scoredCount: 0,
      plannedTotal: 50,
    });
    expect(line).toContain("0/50 scored");
    expect(line).toContain("Estimating…");
  });
});
