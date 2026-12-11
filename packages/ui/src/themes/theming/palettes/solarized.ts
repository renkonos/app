import { accentRamp, neutralRamp, type RampStep } from "../oklch-ramp";
import { buildModePalette } from "./build-palette";
import type { ThemeFamilyDefinition } from "./types";

const DARK_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.2,
  900: 0.26,
  850: 0.3,
  800: 0.34,
  750: 0.42,
  700: 0.5,
  650: 0.6,
  600: 0.68,
  500: 0.74,
  400: 0.82,
  300: 0.88,
  200: 0.93,
};

const LIGHT_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.98,
  900: 0.955,
  850: 0.922,
  800: 0.888,
  750: 0.85,
  700: 0.805,
  650: 0.735,
  600: 0.605,
  500: 0.505,
  400: 0.445,
  300: 0.3,
  200: 0.22,
};

export const solarizedPalette = (): ThemeFamilyDefinition => ({
  id: "solarized",
  label: "Solarized",
  description: "Classic low-contrast cyan-blue accents (dark & light).",
  group: "classic",
  supportsLight: true,
  dark: buildModePalette({
    neutral: neutralRamp(205, 0.045, DARK_NEUTRALS),
    primary: accentRamp(220, 0.12, {
      400: { l: 0.8, c: 0.11 },
      500: { l: 0.74, c: 0.12 },
    }),
    danger: accentRamp(28, 0.14, { 500: { l: 0.73, c: 0.14 } }),
    warning: accentRamp(78, 0.1, { 500: { l: 0.82, c: 0.1 } }),
    healthy: accentRamp(170, 0.11, { 500: { l: 0.78, c: 0.11 } }),
    charts: {
      chart5: { l: 0.74, c: 0.13, h: 330 },
    },
    gradientStop: { l: 0.32, c: 0.04, h: 205 },
    gradientAlpha: 0.3,
    swatchWarningOrHealthy: "healthy",
  }),
  light: buildModePalette({
    // Solarized Light: iconic warm parchment Base3 (#fdf6e3) + Base2 (#eee8d5) + Solarized Blue (#268bd2) & Cyan (#2aa198).
    neutral: neutralRamp(93, 0.032, LIGHT_NEUTRALS),
    primary: accentRamp(242, 0.14, {
      400: { l: 0.56, c: 0.13 },
      500: { l: 0.5, c: 0.14 },
    }),
    danger: accentRamp(27, 0.18, { 500: { l: 0.5, c: 0.18 } }),
    warning: accentRamp(85, 0.14, { 500: { l: 0.56, c: 0.14 } }),
    healthy: accentRamp(185, 0.11, { 500: { l: 0.52, c: 0.11 } }),
    charts: {
      chart5: { l: 0.5, c: 0.16, h: 335 },
    },
    gradientStop: { l: 1, c: 0.01, h: 93 },
    gradientAlpha: 0.2,
    swatchWarningOrHealthy: "healthy",
  }),
});
