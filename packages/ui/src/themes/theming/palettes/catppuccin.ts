import { accentRamp, neutralRamp, type RampStep } from "../oklch-ramp";
import { buildModePalette } from "./build-palette";
import type { ThemeFamilyDefinition } from "./types";

const DARK_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.18,
  900: 0.22,
  850: 0.26,
  800: 0.3,
  750: 0.34,
  700: 0.4,
  650: 0.48,
  600: 0.55,
  500: 0.75,
  400: 0.82,
  300: 0.87,
  200: 0.91,
};

/** Catppuccin Latte (Light) */
const LIGHT_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.992,
  900: 0.955,
  850: 0.925,
  800: 0.89,
  750: 0.85,
  700: 0.81,
  650: 0.74,
  600: 0.61,
  500: 0.51,
  400: 0.45,
  300: 0.29,
  200: 0.2,
};

export const catppuccinPalette = (): ThemeFamilyDefinition => ({
  id: "catppuccin",
  label: "Catppuccin",
  description: "Soothing pastel palette in Mocha (dark) and Latte (light).",
  group: "classic",
  supportsLight: true,
  dark: buildModePalette({
    neutral: neutralRamp(277, 0.028, DARK_NEUTRALS),
    primary: accentRamp(255, 0.11, {
      400: { l: 0.82, c: 0.1 },
      500: { l: 0.77, c: 0.11 },
    }),
    danger: accentRamp(12, 0.13, { 500: { l: 0.76, c: 0.13 } }),
    warning: accentRamp(87, 0.09, { 500: { l: 0.92, c: 0.07 } }),
    healthy: accentRamp(143, 0.11, { 500: { l: 0.86, c: 0.11 } }),
    charts: {
      chart5: { l: 0.8, c: 0.1, h: 200 },
    },
    gradientStop: { l: 0.32, c: 0.035, h: 277 },
    gradientAlpha: 0.4,
    swatchWarningOrHealthy: "healthy",
  }),
  light: buildModePalette({
    // Catppuccin Latte: cool periwinkle-grey Base (#eff1f5) + Mantle (#e6e9ef) + vivid Mauve (#8839ef).
    neutral: neutralRamp(265, 0.018, LIGHT_NEUTRALS),
    primary: accentRamp(295, 0.23, {
      400: { l: 0.55, c: 0.22 },
      500: { l: 0.49, c: 0.23 },
    }),
    danger: accentRamp(15, 0.2, { 500: { l: 0.49, c: 0.2 } }),
    warning: accentRamp(72, 0.14, { 500: { l: 0.56, c: 0.14 } }),
    healthy: accentRamp(140, 0.15, { 500: { l: 0.49, c: 0.15 } }),
    charts: {
      chart5: { l: 0.52, c: 0.14, h: 215 },
    },
    gradientStop: { l: 1, c: 0.004, h: 265 },
    gradientAlpha: 0.18,
    swatchWarningOrHealthy: "healthy",
  }),
});
