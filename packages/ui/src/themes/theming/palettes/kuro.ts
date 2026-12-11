import { accentRamp, neutralRamp, type RampStep } from "../oklch-ramp";
import { buildModePalette } from "./build-palette";
import type { ThemeFamilyDefinition } from "./types";

const DARK_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.09,
  900: 0.12,
  850: 0.15,
  800: 0.19,
  750: 0.23,
  700: 0.27,
  650: 0.34,
  600: 0.48,
  500: 0.58,
  400: 0.74,
  300: 0.87,
  200: 0.94,
};

/** Light: crisp bone paper & cool sumi ink. */
const LIGHT_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.995,
  900: 0.96,
  850: 0.93,
  800: 0.895,
  750: 0.86,
  700: 0.82,
  650: 0.75,
  600: 0.62,
  500: 0.52,
  400: 0.46,
  300: 0.29,
  200: 0.18,
};

export const kuroPalette = (): ThemeFamilyDefinition => ({
  id: "kuro",
  label: "Kuro (黒)",
  description: "Blackened slate & obsidian with crisp titanium white.",
  group: "signature",
  supportsLight: true,
  dark: buildModePalette({
    neutral: neutralRamp(55, 0.004, DARK_NEUTRALS),
    primary: accentRamp(95, 0.012, {
      400: { l: 0.88, c: 0.012 },
      500: { l: 0.84, c: 0.01 },
    }),
    danger: accentRamp(22, 0.15, { 500: { l: 0.63, c: 0.15 } }),
    warning: accentRamp(78, 0.09, { 500: { l: 0.74, c: 0.09 } }),
    healthy: accentRamp(145, 0.05, { 500: { l: 0.68, c: 0.05 } }),
    charts: {
      chart1: { l: 0.7, c: 0.09, h: 235 },
      chart5: { l: 0.68, c: 0.08, h: 295 },
    },
    gradientStop: { l: 0.14, c: 0.004, h: 55 },
    gradientAlpha: 0.14,
    swatchWarningOrHealthy: "healthy",
  }),
  light: buildModePalette({
    neutral: neutralRamp(55, 0.006, LIGHT_NEUTRALS),
    primary: accentRamp(55, 0.02, {
      400: { l: 0.32, c: 0.02 },
      500: { l: 0.22, c: 0.015 },
    }),
    danger: accentRamp(22, 0.15, { 500: { l: 0.5, c: 0.15 } }),
    warning: accentRamp(78, 0.1, { 500: { l: 0.58, c: 0.1 } }),
    healthy: accentRamp(145, 0.06, { 500: { l: 0.48, c: 0.06 } }),
    charts: {
      chart1: { l: 0.48, c: 0.1, h: 235 },
      chart5: { l: 0.48, c: 0.09, h: 295 },
    },
    gradientStop: { l: 1, c: 0.002, h: 55 },
    gradientAlpha: 0.16,
    swatchWarningOrHealthy: "healthy",
  }),
});
