import { describe, expect, test } from "bun:test";
import { isSpreadEnoughForFit, MIN_FIT_SPREAD } from "./fit-spread";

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
