import type { DashboardThemeId } from "../../dashboard-theme-ids";

export {
  DASHBOARD_THEME_IDS,
  type DashboardThemeId,
  THEME_FAMILIES_WITH_LIGHT,
  type ThemeFamilyWithLight,
  themeSupportsLight,
} from "../../dashboard-theme-ids";

export type ThemePaletteVars = Record<string, string>;

export type ThemeModePalette = {
  vars: ThemePaletteVars;
  bodyGradientTop: string;
  swatches: readonly [string, string, string];
};

export type ThemeGroup = "signature" | "classic";

export type ThemeFamilyDefinition = {
  id: DashboardThemeId;
  label: string;
  description: string;
  group: ThemeGroup;
  supportsLight: boolean;
  dark: ThemeModePalette;
  light?: ThemeModePalette;
};

/** @deprecated Prefer ThemeFamilyDefinition — kept for gradual call-site clarity. */
export type ThemePaletteDefinition = ThemeFamilyDefinition;
