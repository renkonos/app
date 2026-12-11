import { accentRamp, neutralRamp, type RampStep } from "../oklch-ramp";
import { buildModePalette } from "./build-palette";
import type { ThemeFamilyDefinition } from "./types";

const DARK_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.14,
  900: 0.17,
  850: 0.2,
  800: 0.23,
  750: 0.27,
  700: 0.31,
  650: 0.36,
  600: 0.5,
  500: 0.68,
  400: 0.78,
  300: 0.86,
  200: 0.91,
};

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
  400: 0.45,
  300: 0.29,
  200: 0.2,
};

export const recallPalette = (): ThemeFamilyDefinition => ({
  id: "recall",
  label: "Memory Console",
  description: "Warm archival paper and sage accents with light/dark variants.",
  group: "signature",
  supportsLight: true,
  dark: buildModePalette({
    neutral: neutralRamp(80, 0.012, DARK_NEUTRALS),
    primary: accentRamp(155, 0.08, {
      400: { l: 0.72 },
      500: { l: 0.68, c: 0.07 },
    }),
    danger: accentRamp(35, 0.12, { 500: { l: 0.65, c: 0.12 } }),
    warning: accentRamp(75, 0.11, { 500: { l: 0.78, c: 0.11 } }),
    healthy: accentRamp(155, 0.08, { 500: { l: 0.72, c: 0.08 } }),
    charts: {
      chart2: { l: 0.7, c: 0.09, h: 230 },
      chart5: { l: 0.68, c: 0.09, h: 310 },
    },
    gradientStop: { l: 0.22, c: 0.014, h: 80 },
    gradientAlpha: 0.35,
    swatchWarningOrHealthy: "warning",
  }),
  light: buildModePalette({
    neutral: neutralRamp(80, 0.011, LIGHT_NEUTRALS),
    primary: accentRamp(155, 0.08, {
      400: { l: 0.48, c: 0.08 },
      500: { l: 0.42, c: 0.08 },
    }),
    danger: accentRamp(35, 0.12, { 500: { l: 0.47, c: 0.12 } }),
    warning: accentRamp(75, 0.11, { 500: { l: 0.52, c: 0.11 } }),
    healthy: accentRamp(155, 0.08, { 500: { l: 0.44, c: 0.08 } }),
    charts: {
      chart2: { l: 0.48, c: 0.09, h: 230 },
      chart5: { l: 0.48, c: 0.09, h: 310 },
    },
    gradientStop: { l: 1, c: 0.004, h: 80 },
    gradientAlpha: 0.18,
    swatchWarningOrHealthy: "warning",
  }),
});
