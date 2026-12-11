import { accentRamp, neutralRamp, type RampStep } from "../oklch-ramp";
import { buildModePalette } from "./build-palette";
import type { ThemeFamilyDefinition } from "./types";

/**
 * Dark: charcoal slate (logo ground). Low chroma — tactile stone, not warm wood.
 * Tuned to sit near #1A1A1A–#222 with warm stone foreground (~#D8D5CF).
 */
const DARK_NEUTRALS: Partial<Record<RampStep, number>> = {
  950: 0.12,
  900: 0.16,
  850: 0.2,
  800: 0.24,
  750: 0.28,
  700: 0.33,
  650: 0.4,
  600: 0.5,
  500: 0.62,
  400: 0.74,
  300: 0.84,
  200: 0.88,
};

/** Light: warm washi ground (900), crisp lifted cards (950), recessed rail (850). */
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
  300: 0.3,
  200: 0.2,
};

export const renkonPalette = (): ThemeFamilyDefinition => ({
  id: "renkon",
  label: "Renkon (蓮根)",
  description:
    "Japandi slate — charcoal stone, warm off-white mark, quiet sage status.",
  group: "signature",
  supportsLight: true,
  dark: buildModePalette({
    // Hue ~70 keeps a whisper of warmth; chroma stays logo-quiet.
    neutral: neutralRamp(70, 0.008, DARK_NEUTRALS),
    // Primary = stone mark color (light-on-dark), not saturated sage.
    primary: accentRamp(70, 0.012, {
      400: { l: 0.9, c: 0.01 },
      500: { l: 0.84, c: 0.012 },
    }),
    danger: accentRamp(32, 0.14, { 500: { l: 0.64, c: 0.14 } }),
    warning: accentRamp(85, 0.09, { 500: { l: 0.76, c: 0.09 } }),
    healthy: accentRamp(145, 0.04, { 500: { l: 0.66, c: 0.04 } }),
    charts: {
      chart1: { l: 0.68, c: 0.09, h: 255 },
      chart5: { l: 0.66, c: 0.08, h: 315 },
    },
    gradientStop: { l: 0.2, c: 0.008, h: 70 },
    gradientAlpha: 0.22,
    swatchWarningOrHealthy: "healthy",
  }),
  light: buildModePalette({
    neutral: neutralRamp(72, 0.01, LIGHT_NEUTRALS),
    primary: accentRamp(70, 0.016, {
      400: { l: 0.34, c: 0.016 },
      500: { l: 0.24, c: 0.014 },
    }),
    danger: accentRamp(32, 0.15, { 500: { l: 0.5, c: 0.15 } }),
    warning: accentRamp(85, 0.1, { 500: { l: 0.58, c: 0.1 } }),
    healthy: accentRamp(145, 0.05, { 500: { l: 0.46, c: 0.05 } }),
    charts: {
      chart1: { l: 0.48, c: 0.1, h: 255 },
      chart5: { l: 0.48, c: 0.09, h: 315 },
    },
    gradientStop: { l: 1, c: 0.004, h: 72 },
    gradientAlpha: 0.2,
    swatchWarningOrHealthy: "healthy",
  }),
});
