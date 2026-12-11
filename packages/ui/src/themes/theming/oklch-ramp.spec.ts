import { describe, expect, it } from "bun:test";
import { DASHBOARD_THEME_INIT_SCRIPT } from "./dashboard-theme";
import { formatOklch, neutralRamp, rampVars } from "./oklch-ramp";
import { DASHBOARD_THEME_PALETTES } from "./palettes";
import { resolveOklch } from "./theme-contrast";

describe("oklch-ramp", () => {
  it("formats oklch with rounded components", () => {
    expect(formatOklch({ l: 0.17777, c: 0.01234, h: 80.1 })).toBe(
      "oklch(0.178 0.012 80.1)",
    );
  });

  it("neutral ramp shares hue across steps", () => {
    const ramp = neutralRamp(277, 0.028, { 900: 0.22, 300: 0.88 });
    const vars = rampVars("neutral", ramp);
    expect(vars["--neutral-900"]).toMatch(/277/);
    expect(vars["--neutral-300"]).toMatch(/277/);
  });

  it("emitted palettes expose ramp and semantic tokens", () => {
    for (const family of DASHBOARD_THEME_PALETTES) {
      const modes = [family.dark, family.light].filter(
        (mode): mode is NonNullable<typeof mode> => mode != null,
      );
      for (const mode of modes) {
        expect(mode.vars["--neutral-900"]).toMatch(/^oklch\(/);
        expect(mode.vars["--primary-500"]).toMatch(/^oklch\(/);
        expect(mode.vars["--primary"]).toBe("var(--primary-500)");
      }
      expect(family.dark.vars["--background"]).toBe("var(--neutral-900)");
      if (family.supportsLight) {
        expect(family.light).toBeDefined();
        expect(family.light?.vars["--background"]).toBe("var(--neutral-900)");
      } else {
        expect(family.light).toBeUndefined();
      }
    }
  });

  it("light surfaces elevate cards over soft paper ground with recessed sidebar", () => {
    for (const family of DASHBOARD_THEME_PALETTES) {
      if (!family.light) continue;
      const vars = family.light.vars;
      expect(vars["--background"]).toBe("var(--neutral-900)");
      expect(vars["--card"]).toBe("var(--neutral-950)");
      expect(vars["--popover"]).toBe("var(--neutral-950)");
      expect(vars["--sidebar"]).toBe("var(--neutral-850)");
      expect(vars["--muted"]).toBe("var(--neutral-800)");
      expect(vars["--sidebar-accent"]).toBe("var(--neutral-750)");

      const cardL = Number(
        /oklch\(([\d.]+)/.exec(vars["--neutral-950"] ?? "")?.[1],
      );
      const groundL = Number(
        /oklch\(([\d.]+)/.exec(vars["--neutral-900"] ?? "")?.[1],
      );
      const sidebarL = Number(
        /oklch\(([\d.]+)/.exec(vars["--neutral-850"] ?? "")?.[1],
      );
      const accentL = Number(
        /oklch\(([\d.]+)/.exec(vars["--neutral-750"] ?? "")?.[1],
      );
      expect(cardL).toBeGreaterThan(groundL);
      expect(sidebarL).toBeLessThan(groundL);
      expect(accentL).toBeLessThan(sidebarL);
    }
  });

  it("dark surfaces follow shadcn stack (card/sidebar raised above bg)", () => {
    for (const family of DASHBOARD_THEME_PALETTES) {
      const vars = family.dark.vars;
      expect(vars["--background"]).toBe("var(--neutral-900)");
      expect(vars["--card"]).toBe("var(--neutral-850)");
      expect(vars["--popover"]).toBe("var(--neutral-850)");
      expect(vars["--sidebar"]).toBe("var(--neutral-850)");

      const groundL = Number(
        /oklch\(([\d.]+)/.exec(vars["--neutral-900"] ?? "")?.[1],
      );
      const raisedL = Number(
        /oklch\(([\d.]+)/.exec(vars["--neutral-850"] ?? "")?.[1],
      );
      expect(raisedL).toBeGreaterThan(groundL);
    }
  });

  it("emits destructive-foreground and 5 distinct chart hues per mode", () => {
    for (const family of DASHBOARD_THEME_PALETTES) {
      const modes = [family.dark, family.light].filter(
        (mode): mode is NonNullable<typeof mode> => mode != null,
      );
      for (const mode of modes) {
        expect(mode.vars["--destructive-foreground"]).toBe(
          "var(--neutral-950)",
        );
        const chartHues = [1, 2, 3, 4, 5].map((i) => {
          const stop = resolveOklch(mode.vars, `--chart-${i}`);
          expect(stop).not.toBeNull();
          return Math.round(stop?.h ?? -1);
        });
        expect(new Set(chartHues).size).toBe(5);
      }
    }
  });

  it("init script resolves system color mode via matchMedia", () => {
    expect(DASHBOARD_THEME_INIT_SCRIPT).toContain('m==="system"');
    expect(DASHBOARD_THEME_INIT_SCRIPT).toContain("prefers-color-scheme: dark");
  });
});
