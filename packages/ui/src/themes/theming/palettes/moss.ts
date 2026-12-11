import { accentRamp, neutralRamp, type RampStep } from "../oklch-ramp";
import { buildModePalette } from "./build-palette";
import type { ThemeFamilyDefinition } from "./types";

const DARK_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.12,
  900: 0.15,
  850: 0.18,
  800: 0.22,
  750: 0.25,
  700: 0.29,
  650: 0.35,
  600: 0.49,
  500: 0.6,
  400: 0.74,
  300: 0.84,
  200: 0.89,
};

/** Light: pale stone & moss. */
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
  300: 0.3,
  200: 0.21,
};

export const mossPalette = (): ThemeFamilyDefinition => ({
  id: "moss",
  label: "Moss (苔)",
  description: "Japanese moss garden with deep sage & stone.",
  group: "signature",
  supportsLight: true,
  dark: buildModePalette({
    neutral: neutralRamp(148, 0.018, DARK_NEUTRALS),
    primary: accentRamp(148, 0.1, {
      400: { l: 0.7, c: 0.095 },
      500: { l: 0.62, c: 0.1 },
    }),
    danger: accentRamp(28, 0.14, { 500: { l: 0.64, c: 0.14 } }),
    warning: accentRamp(95, 0.09, { 500: { l: 0.72, c: 0.09 } }),
    healthy: accentRamp(148, 0.1, { 500: { l: 0.64, c: 0.1 } }),
    charts: {
      chart2: { l: 0.66, c: 0.09, h: 215 },
      chart5: { l: 0.66, c: 0.09, h: 315 },
    },
    gradientStop: { l: 0.2, c: 0.022, h: 148 },
    gradientAlpha: 0.3,
    swatchWarningOrHealthy: "healthy",
  }),
  light: buildModePalette({
    neutral: neutralRamp(148, 0.011, LIGHT_NEUTRALS),
    primary: accentRamp(148, 0.09, {
      400: { l: 0.48, c: 0.09 },
      500: { l: 0.42, c: 0.09 },
    }),
    danger: accentRamp(28, 0.14, { 500: { l: 0.48, c: 0.14 } }),
    warning: accentRamp(95, 0.1, { 500: { l: 0.52, c: 0.1 } }),
    healthy: accentRamp(148, 0.09, { 500: { l: 0.44, c: 0.09 } }),
    charts: {
      chart2: { l: 0.48, c: 0.09, h: 215 },
      chart5: { l: 0.48, c: 0.09, h: 315 },
    },
    gradientStop: { l: 1, c: 0.004, h: 148 },
    gradientAlpha: 0.18,
    swatchWarningOrHealthy: "healthy",
  }),
});
