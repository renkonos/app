import { describe, expect, test } from "bun:test";
import { fitRadius, isSpreadEnoughForFit, MIN_FIT_SPREAD } from "./fit-spread";

describe("isSpreadEnoughForFit", () => {
  test("rejects origin pile / single-node radius", () => {
    expect(isSpreadEnoughForFit(0)).toBe(false);
    expect(isSpreadEnoughForFit(MIN_FIT_SPREAD - 0.01)).toBe(false);
  });

  test("accepts a settled neighborhood bbox", () => {
    expect(isSpreadEnoughForFit(MIN_FIT_SPREAD)).toBe(true);
    expect(isSpreadEnoughForFit(40)).toBe(true);
  });
});

describe("fitRadius", () => {
  test("keeps the radius when the viewport is as wide as it is high", () => {
    expect(fitRadius(40, { width: 1052, height: 810 })).toBe(40);
    expect(fitRadius(40, { width: 600, height: 600 })).toBe(40);
  });

  test("grows the radius by the missing width in portrait", () => {
    expect(fitRadius(40, { width: 300, height: 600 })).toBe(80);
  });

  test("stays finite before the first layout", () => {
    expect(fitRadius(40, { width: 0, height: 0 })).toBe(40);
  });
});
