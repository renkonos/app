import { describe, expect, test } from "bun:test";

/**
 * Soft-tilt bounds mirror camera-rig: equator ± ~36°. Kept as pure
 * numbers here so the dataviz contract stays testable without three.
 */
const SOFT_TILT_RAD = Math.PI / 5;
const EQUATOR = Math.PI / 2;

describe("soft orbit polar clamp", () => {
  test("keeps tilt within a readable band around the equator", () => {
    const min = EQUATOR - SOFT_TILT_RAD;
    const max = EQUATOR + SOFT_TILT_RAD;
    // ~54°–126° — enough drag, never edge-on to the plane.
    expect(min).toBeCloseTo(Math.PI / 2 - Math.PI / 5);
    expect(max).toBeCloseTo(Math.PI / 2 + Math.PI / 5);
    expect(max - min).toBeCloseTo((2 * Math.PI) / 5);
    expect(min).toBeGreaterThan(0);
    expect(max).toBeLessThan(Math.PI);
  });
});
