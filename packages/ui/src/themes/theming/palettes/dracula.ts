import { accentRamp, neutralRamp, type RampStep } from "../oklch-ramp";
import { buildModePalette } from "./build-palette";
import type { ThemeFamilyDefinition } from "./types";

const DARK_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.15,
  900: 0.27,
  850: 0.3,
  800: 0.34,
  750: 0.38,
  700: 0.42,
  650: 0.48,
  600: 0.55,
  500: 0.58,
  400: 0.82,
  300: 0.92,
  200: 0.97,
};

/** Dracula Light: soft lavender-framed chrome + rich plum status bar. */
const LIGHT_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.992,
  900: 0.965,
  850: 0.93,
  800: 0.89,
  750: 0.85,
  700: 0.81,
  650: 0.74,
  600: 0.61,
  500: 0.51,
  400: 0.45,
  300: 0.28,
  200: 0.19,
};

export const draculaPalette = (): ThemeFamilyDefinition => ({
  id: "dracula",
  label: "Dracula",
  description: "Vibrant purple & magenta accents with dark/light options.",
  group: "classic",
  supportsLight: true,
  dark: buildModePalette({
    neutral: neutralRamp(275, 0.03, DARK_NEUTRALS),
    primary: accentRamp(300, 0.14, {
      400: { l: 0.82, c: 0.13 },
      500: { l: 0.78, c: 0.14 },
    }),
    danger: accentRamp(25, 0.22, { 500: { l: 0.72, c: 0.2 } }),
    warning: accentRamp(95, 0.12, { 500: { l: 0.94, c: 0.12 } }),
    healthy: accentRamp(145, 0.2, { 500: { l: 0.86, c: 0.2 } }),
    charts: {
      chart5: { l: 0.82, c: 0.12, h: 205 },
    },
    gradientStop: { l: 0.38, c: 0.04, h: 275 },
    gradientAlpha: 0.35,
    swatchWarningOrHealthy: "healthy",
  }),
  light: buildModePalette({
    // Soft lavender chrome (#efedf6) + crisp off-white canvas + plum status bar (#705697).
    neutral: neutralRamp(282, 0.022, LIGHT_NEUTRALS),
    primary: accentRamp(288, 0.2, {
      400: { l: 0.53, c: 0.19 },
      500: { l: 0.47, c: 0.2 },
    }),
    danger: accentRamp(12, 0.21, { 500: { l: 0.48, c: 0.21 } }),
    warning: accentRamp(62, 0.15, { 500: { l: 0.54, c: 0.15 } }),
    healthy: accentRamp(145, 0.17, { 500: { l: 0.46, c: 0.17 } }),
    charts: {
      chart5: { l: 0.5, c: 0.2, h: 348 },
    },
    statusBar: {
      bg: { l: 0.46, c: 0.13, h: 292 },
      fg: { l: 0.98, c: 0.008, h: 282 },
    },
    gradientStop: { l: 1, c: 0.004, h: 282 },
    gradientAlpha: 0.18,
    swatchWarningOrHealthy: "healthy",
  }),
});
