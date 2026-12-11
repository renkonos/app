import { bambooPalette } from "./bamboo";
import { bizenPalette } from "./bizen";
import { catppuccinPalette } from "./catppuccin";
import { draculaPalette } from "./dracula";
import { kuroPalette } from "./kuro";
import { mossPalette } from "./moss";
import { recallPalette } from "./recall";
import { renkonPalette } from "./renkon";
import { solarizedPalette } from "./solarized";
import { tokyoNightPalette } from "./tokyo-night";
import type { DashboardThemeId, ThemeFamilyDefinition } from "./types";
import { DASHBOARD_THEME_IDS } from "./types";

export type {
  DashboardThemeId,
  ThemeFamilyDefinition,
  ThemeGroup,
  ThemeModePalette,
  ThemePaletteDefinition,
  ThemePaletteVars,
} from "./types";
export {
  DASHBOARD_THEME_IDS,
  THEME_FAMILIES_WITH_LIGHT,
  themeSupportsLight,
} from "./types";

export const DASHBOARD_THEME_PALETTES: readonly ThemeFamilyDefinition[] = [
  renkonPalette(),
  kuroPalette(),
  mossPalette(),
  bizenPalette(),
  bambooPalette(),
  recallPalette(),
  catppuccinPalette(),
  draculaPalette(),
  solarizedPalette(),
  tokyoNightPalette(),
] as const;

export const isDashboardThemeId = (value: string): value is DashboardThemeId =>
  (DASHBOARD_THEME_IDS as readonly string[]).includes(value);
