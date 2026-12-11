export const DASHBOARD_THEME_IDS = [
  "renkon",
  "kuro",
  "moss",
  "bizen",
  "bamboo",
  "recall",
  "catppuccin",
  "dracula",
  "solarized",
  "tokyo-night",
] as const;

export type DashboardThemeId = (typeof DASHBOARD_THEME_IDS)[number];

/** Families that ship both dark and light OKLCH ramps. */
export const THEME_FAMILIES_WITH_LIGHT = [
  "renkon",
  "kuro",
  "moss",
  "bizen",
  "bamboo",
  "recall",
  "catppuccin",
  "dracula",
  "solarized",
  "tokyo-night",
] as const satisfies readonly DashboardThemeId[];

export type ThemeFamilyWithLight = (typeof THEME_FAMILIES_WITH_LIGHT)[number];

export const themeSupportsLight = (id: DashboardThemeId): boolean =>
  (THEME_FAMILIES_WITH_LIGHT as readonly string[]).includes(id);
