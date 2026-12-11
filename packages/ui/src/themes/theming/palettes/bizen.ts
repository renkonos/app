import { accentRamp, neutralRamp, type RampStep } from "../oklch-ramp";
import { buildModePalette } from "./build-palette";
import type { ThemeFamilyDefinition } from "./types";

const DARK_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.13,
  900: 0.16,
  850: 0.2,
  800: 0.24,
  750: 0.27,
  700: 0.31,
  650: 0.37,
  600: 0.5,
  500: 0.63,
  400: 0.76,
  300: 0.86,
  200: 0.91,
};

/** Light: warm washi & clay. */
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
  300: 0.31,
  200: 0.22,
};

export const bizenPalette = (): ThemeFamilyDefinition => ({
  id: "bizen",
  label: "Bizen (備前)",
  description: "Bizen pottery warm terracotta & ochre stone.",
  group: "signature",
  supportsLight: true,
  dark: buildModePalette({
    neutral: neutralRamp(42, 0.022, DARK_NEUTRALS),
    primary: accentRamp(38, 0.135, {
      400: { l: 0.72, c: 0.13 },
      500: { l: 0.64, c: 0.135 },
    }),
    danger: accentRamp(25, 0.16, { 500: { l: 0.65, c: 0.16 } }),
    warning: accentRamp(72, 0.12, { 500: { l: 0.76, c: 0.12 } }),
    healthy: accentRamp(150, 0.065, { 500: { l: 0.64, c: 0.065 } }),
    charts: {
      chart1: { l: 0.66, c: 0.1, h: 245 },
      chart5: { l: 0.66, c: 0.1, h: 315 },
    },
    gradientStop: { l: 0.22, c: 0.028, h: 42 },
    gradientAlpha: 0.36,
    swatchWarningOrHealthy: "warning",
  }),
  light: buildModePalette({
    neutral: neutralRamp(42, 0.012, LIGHT_NEUTRALS),
    primary: accentRamp(38, 0.13, {
      400: { l: 0.52, c: 0.12 },
      500: { l: 0.46, c: 0.13 },
    }),
    danger: accentRamp(25, 0.16, { 500: { l: 0.48, c: 0.16 } }),
    warning: accentRamp(72, 0.12, { 500: { l: 0.55, c: 0.12 } }),
    healthy: accentRamp(150, 0.07, { 500: { l: 0.46, c: 0.07 } }),
    charts: {
      chart1: { l: 0.48, c: 0.11, h: 245 },
      chart5: { l: 0.48, c: 0.1, h: 315 },
    },
    gradientStop: { l: 1, c: 0.004, h: 42 },
    gradientAlpha: 0.18,
    swatchWarningOrHealthy: "warning",
  }),
});
