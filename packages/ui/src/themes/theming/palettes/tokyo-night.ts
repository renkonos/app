import { accentRamp, neutralRamp, type RampStep } from "../oklch-ramp";
import { buildModePalette } from "./build-palette";
import type { ThemeFamilyDefinition } from "./types";

const DARK_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.14,
  900: 0.2,
  850: 0.24,
  800: 0.28,
  750: 0.33,
  700: 0.4,
  650: 0.48,
  600: 0.58,
  500: 0.7,
  400: 0.8,
  300: 0.88,
  200: 0.94,
};

/** Tokyo Night Day (Light) */
const LIGHT_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.992,
  900: 0.955,
  850: 0.925,
  800: 0.89,
  750: 0.85,
  700: 0.805,
  650: 0.73,
  600: 0.6,
  500: 0.5,
  400: 0.44,
  300: 0.28,
  200: 0.19,
};

export const tokyoNightPalette = (): ThemeFamilyDefinition => ({
  id: "tokyo-night",
  label: "Tokyo Night",
  description: "Electric blue-violet accents with Night and Day modes.",
  group: "classic",
  supportsLight: true,
  dark: buildModePalette({
    neutral: neutralRamp(255, 0.045, DARK_NEUTRALS),
    primary: accentRamp(262, 0.15, {
      400: { l: 0.78, c: 0.15 },
      500: { l: 0.72, c: 0.16 },
    }),
    danger: accentRamp(20, 0.2, { 500: { l: 0.69, c: 0.2 } }),
    warning: accentRamp(75, 0.13, { 500: { l: 0.82, c: 0.13 } }),
    healthy: accentRamp(170, 0.14, { 500: { l: 0.78, c: 0.14 } }),
    charts: {
      chart5: { l: 0.74, c: 0.15, h: 325 },
    },
    gradientStop: { l: 0.3, c: 0.05, h: 258 },
    gradientAlpha: 0.34,
    swatchWarningOrHealthy: "healthy",
  }),
  light: buildModePalette({
    neutral: neutralRamp(255, 0.015, LIGHT_NEUTRALS),
    primary: accentRamp(262, 0.15, {
      400: { l: 0.48, c: 0.14 },
      500: { l: 0.42, c: 0.15 },
    }),
    danger: accentRamp(20, 0.2, { 500: { l: 0.47, c: 0.2 } }),
    warning: accentRamp(75, 0.13, { 500: { l: 0.52, c: 0.13 } }),
    healthy: accentRamp(170, 0.14, { 500: { l: 0.44, c: 0.14 } }),
    charts: {
      chart5: { l: 0.48, c: 0.15, h: 325 },
    },
    gradientStop: { l: 1, c: 0.004, h: 258 },
    gradientAlpha: 0.18,
    swatchWarningOrHealthy: "healthy",
  }),
});
