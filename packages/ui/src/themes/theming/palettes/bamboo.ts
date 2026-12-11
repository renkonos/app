import { accentRamp, neutralRamp, type RampStep } from "../oklch-ramp";
import { buildModePalette } from "./build-palette";
import type { ThemeFamilyDefinition } from "./types";

const DARK_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.13,
  900: 0.16,
  850: 0.19,
  800: 0.23,
  750: 0.27,
  700: 0.32,
  650: 0.38,
  600: 0.5,
  500: 0.62,
  400: 0.76,
  300: 0.86,
  200: 0.91,
};

/** Light: bamboo paper, pale sage & linen tones. */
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

export const bambooPalette = (): ThemeFamilyDefinition => ({
  id: "bamboo",
  label: "Bamboo (竹)",
  description:
    "Natural bamboo stalk & paper with sage and olive green accents.",
  group: "signature",
  supportsLight: true,
  dark: buildModePalette({
    neutral: neutralRamp(136, 0.024, DARK_NEUTRALS),
    primary: accentRamp(136, 0.11, {
      400: { l: 0.72, c: 0.11 },
      500: { l: 0.63, c: 0.12 },
    }),
    danger: accentRamp(26, 0.14, { 500: { l: 0.64, c: 0.14 } }),
    warning: accentRamp(92, 0.11, { 500: { l: 0.74, c: 0.11 } }),
    healthy: accentRamp(136, 0.11, { 500: { l: 0.65, c: 0.11 } }),
    charts: {
      chart2: { l: 0.68, c: 0.1, h: 220 },
      chart5: { l: 0.68, c: 0.1, h: 300 },
    },
    gradientStop: { l: 0.22, c: 0.028, h: 136 },
    gradientAlpha: 0.32,
    swatchWarningOrHealthy: "healthy",
  }),
  light: buildModePalette({
    neutral: neutralRamp(136, 0.013, LIGHT_NEUTRALS),
    primary: accentRamp(136, 0.1, {
      400: { l: 0.48, c: 0.1 },
      500: { l: 0.42, c: 0.11 },
    }),
    danger: accentRamp(26, 0.14, { 500: { l: 0.48, c: 0.14 } }),
    warning: accentRamp(92, 0.11, { 500: { l: 0.52, c: 0.11 } }),
    healthy: accentRamp(136, 0.1, { 500: { l: 0.42, c: 0.1 } }),
    charts: {
      chart2: { l: 0.48, c: 0.1, h: 220 },
      chart5: { l: 0.48, c: 0.1, h: 300 },
    },
    gradientStop: { l: 1, c: 0.004, h: 136 },
    gradientAlpha: 0.18,
    swatchWarningOrHealthy: "healthy",
  }),
});
