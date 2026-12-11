import { describe, expect, test } from "bun:test";
import { renkonPalette } from "./palettes/renkon";
import {
  auditContrastPairs,
  auditVisualWeight,
  classifyContrast,
  contrastRatio,
  parseOklch,
  relativeLuminance,
  resolveOklch,
} from "./theme-contrast";

describe("theme-contrast math", () => {
  test("black vs white is ~21:1", () => {
    const black = { l: 0, c: 0, h: 0 };
    const white = { l: 1, c: 0, h: 0 };
    expect(contrastRatio(black, white)).toBeGreaterThan(20);
    expect(contrastRatio(black, white)).toBeLessThan(22);
  });

  test("identical colors are 1:1", () => {
    const stone = { l: 0.5, c: 0.02, h: 70 };
    expect(contrastRatio(stone, stone)).toBeCloseTo(1, 5);
  });

  test("relative luminance rises with OKLCH L for neutrals", () => {
    const dark = relativeLuminance({ l: 0.2, c: 0.01, h: 70 });
    const light = relativeLuminance({ l: 0.85, c: 0.01, h: 70 });
    expect(light).toBeGreaterThan(dark);
  });

  test("classifyContrast thresholds", () => {
    expect(classifyContrast(7)).toBe("AAA");
    expect(classifyContrast(4.5)).toBe("AA");
    expect(classifyContrast(3)).toBe("AA-large");
    expect(classifyContrast(2.9)).toBe("fail");
  });

  test("parseOklch reads formatted stops", () => {
    expect(parseOklch("oklch(0.16 0.008 70)")).toEqual({
      l: 0.16,
      c: 0.008,
      h: 70,
    });
    expect(parseOklch("nope")).toBeNull();
  });
});

describe("resolveOklch / renkon audit", () => {
  test("follows var() indirection to ramp stops", () => {
    const { vars } = renkonPalette().dark;
    const bg = resolveOklch(vars, "--background");
    const n900 = resolveOklch(vars, "--neutral-900");
    expect(bg).toEqual(n900);
    expect(bg?.l).toBeCloseTo(0.16, 2);
  });

  test("renkon dark passes core text pairs", () => {
    const results = auditContrastPairs(renkonPalette().dark.vars);
    const core = results.filter((r) =>
      ["fg/bg", "card-fg/card", "primary-fg/primary"].includes(r.name),
    );
    expect(core.every((r) => r.ok)).toBe(true);
  });

  test("renkon dark neutral ramp has rising L", () => {
    const notes = auditVisualWeight(renkonPalette().dark.vars, "dark");
    expect(notes.filter((n) => n.code === "ramp-order")).toHaveLength(0);
  });

  test("renkon light neutral ramp falls in L (inverted scale)", () => {
    const light = renkonPalette().light;
    expect(light).toBeDefined();
    if (!light) return;
    const notes = auditVisualWeight(light.vars, "light");
    expect(notes.filter((n) => n.code === "ramp-order")).toHaveLength(0);
  });
});
