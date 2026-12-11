import { describe, expect, it } from "bun:test";
import { formatBytes } from "./format-bytes";

describe("formatBytes", () => {
  it("formats zero", () => {
    expect(formatBytes(0)).toBe("0 B");
  });

  it("formats small byte values", () => {
    expect(formatBytes(500)).toBe("500 B");
  });

  it("formats kilobytes with one decimal when needed", () => {
    expect(formatBytes(1536)).toBe("1.5 KB");
  });

  it("formats megabytes", () => {
    expect(formatBytes(42 * 1024 * 1024)).toBe("42 MB");
  });

  it("formats gigabytes", () => {
    expect(formatBytes(Math.floor(1.4 * 1024 * 1024 * 1024))).toBe("1.4 GB");
  });

  it("treats non-finite as zero B", () => {
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe("0 B");
  });

  it("treats negative as zero B", () => {
    expect(formatBytes(-1)).toBe("0 B");
  });
});
