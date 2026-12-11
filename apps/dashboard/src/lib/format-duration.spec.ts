import { describe, expect, it } from "bun:test";
import { formatDuration, formatRate } from "./format-duration";

describe("formatDuration", () => {
  it("formats sub-second as ms", () => {
    expect(formatDuration(0)).toBe("0ms");
    expect(formatDuration(120)).toBe("120ms");
    expect(formatDuration(999)).toBe("999ms");
  });

  it("keeps one decimal in the 1s-10s range", () => {
    expect(formatDuration(1000)).toBe("1.0s");
    expect(formatDuration(1400)).toBe("1.4s");
    expect(formatDuration(9900)).toBe("9.9s");
  });

  it("rounds to whole seconds at 10s+", () => {
    expect(formatDuration(10_000)).toBe("10s");
    expect(formatDuration(45_499)).toBe("45s");
    expect(formatDuration(59_999)).toBe("60s");
  });

  it("formats minutes with seconds when nonzero", () => {
    expect(formatDuration(60_000)).toBe("1m");
    expect(formatDuration(137_000)).toBe("2m 17s");
    expect(formatDuration(3_540_000)).toBe("59m");
  });

  it("formats hours with minutes when nonzero", () => {
    expect(formatDuration(3_600_000)).toBe("1h");
    expect(formatDuration(3_900_000)).toBe("1h 5m");
    expect(formatDuration(36_000_000)).toBe("10h");
  });

  it("treats invalid input as em-dash", () => {
    expect(formatDuration(Number.NaN)).toBe("—");
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatDuration(-1)).toBe("—");
  });
});

describe("formatRate", () => {
  it("computes per-unit rate using formatDuration units", () => {
    // 1400 ms / 3 chunks = 466.7 ms/chunk → 467ms (rounded)
    expect(formatRate(1400, 3, "chunk")).toBe("467ms/chunk");
    // 72_000 ms / 3 = 24_000 ms/chunk → "24s/chunk"
    expect(formatRate(72_000, 3, "chunk")).toBe("24s/chunk");
    // 7000 / 5 = 1400 → "1.4s/chunk" (1s-10s range keeps a decimal)
    expect(formatRate(7000, 5, "chunk")).toBe("1.4s/chunk");
  });

  it("returns null when count is non-positive", () => {
    expect(formatRate(1000, 0, "chunk")).toBeNull();
    expect(formatRate(1000, -1, "chunk")).toBeNull();
  });

  it("returns null on non-finite inputs", () => {
    expect(formatRate(Number.NaN, 5, "chunk")).toBeNull();
    expect(formatRate(1000, Number.POSITIVE_INFINITY, "chunk")).toBeNull();
  });

  it("supports arbitrary unit labels", () => {
    expect(formatRate(2000, 4, "tx")).toBe("500ms/tx");
    expect(formatRate(60_000, 1, "request")).toBe("1m/request");
  });
});
