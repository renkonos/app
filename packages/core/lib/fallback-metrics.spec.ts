import { describe, expect, test } from "bun:test";
import { getFallbackCounts, recordFallback } from "./fallback-metrics";

describe("fallback-metrics", () => {
  test("counts fallbacks by label independently", () => {
    const label = `test: fallback ${crypto.randomUUID()}`;
    expect(getFallbackCounts()[label]).toBeUndefined();

    recordFallback(label);
    recordFallback(label);

    expect(getFallbackCounts()[label]).toBe(2);
  });
});
