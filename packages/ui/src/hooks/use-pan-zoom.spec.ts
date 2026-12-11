import { describe, expect, it } from "bun:test";
import { computeFitTransform } from "./use-pan-zoom";

describe("computeFitTransform", () => {
  it("scales down a diagram wider than the viewport and centers it", () => {
    const transform = computeFitTransform(
      { width: 2000, height: 500 },
      { width: 1000, height: 1000 },
      0,
    );
    expect(transform.scale).toBe(0.5);
    expect(transform.x).toBe(0);
    expect(transform.y).toBe((1000 - 500 * 0.5) / 2);
  });

  it("scales down a diagram taller than the viewport", () => {
    const transform = computeFitTransform(
      { width: 500, height: 2000 },
      { width: 1000, height: 1000 },
      0,
    );
    expect(transform.scale).toBe(0.5);
  });

  it("caps scale at 1:1 for a diagram smaller than the viewport", () => {
    const transform = computeFitTransform(
      { width: 200, height: 100 },
      { width: 1000, height: 1000 },
      0,
    );
    expect(transform.scale).toBe(1);
    expect(transform.x).toBe(400);
    expect(transform.y).toBe(450);
  });

  it("accounts for padding on both sides", () => {
    const transform = computeFitTransform(
      { width: 800, height: 800 },
      { width: 1000, height: 1000 },
      50,
    );
    // Available space is 900x900, so scale is 900/800 clamped to 1.
    expect(transform.scale).toBe(1);
  });

  it("falls back to an identity transform for a zero-sized content", () => {
    expect(
      computeFitTransform({ width: 0, height: 0 }, { width: 500, height: 500 }),
    ).toEqual({ x: 0, y: 0, scale: 1 });
  });
});
