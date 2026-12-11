import { COLOR_MODE_STORAGE_KEY, type ColorMode } from "./color-mode";
import {
  DASHBOARD_THEME_IDS,
  DASHBOARD_THEME_PALETTES,
  type DashboardThemeId,
  type ThemeGroup,
  themeSupportsLight,
} from "./palettes";

export {
  applyColorModeToDocument,
  COLOR_MODE_STORAGE_KEY,
  DEFAULT_COLOR_MODE,
  isColorMode,
  readColorMode,
  resolveEffectiveColorMode,
  writeColorMode,
} from "./color-mode";
export type { ColorMode, DashboardThemeId, ThemeGroup };
export { themeSupportsLight };

export const DASHBOARD_THEME_STORAGE_KEY = "renkonos-dashboard-theme";

export const DEFAULT_DASHBOARD_THEME: DashboardThemeId = "renkon";

export type DashboardThemeMeta = {
  id: DashboardThemeId;
  label: string;
  description: string;
  group: ThemeGroup;
  supportsLight: boolean;
  /** Dark ramp swatches [ground, primary, accent]. */
  swatches: readonly [string, string, string];
  /** Light ramp swatches [ground, primary, accent] (falls back to dark). */
  lightSwatches: readonly [string, string, string];
};

export const DASHBOARD_THEME_OPTIONS: readonly DashboardThemeMeta[] =
  DASHBOARD_THEME_PALETTES.map((family) => ({
    id: family.id,
    label: family.label,
    description: family.description,
    group: family.group,
    supportsLight: family.supportsLight,
    swatches: family.dark.swatches,
    lightSwatches: family.light?.swatches ?? family.dark.swatches,
  }));

export { isDashboardThemeId } from "./palettes";

const VALID_THEMES_JSON = JSON.stringify([...DASHBOARD_THEME_IDS]);
const SUPPORTS_LIGHT_JSON = JSON.stringify(
  DASHBOARD_THEME_PALETTES.filter((f) => f.supportsLight).map((f) => f.id),
);

/**
 * Inline script applied before paint to avoid theme flash on load.
 * Resolves "system" via matchMedia and migrates legacy solarized compound ids.
 */
export const DASHBOARD_THEME_INIT_SCRIPT = `(function(){try{var tk="${DASHBOARD_THEME_STORAGE_KEY}";var mk="${COLOR_MODE_STORAGE_KEY}";var t=localStorage.getItem(tk);var m=localStorage.getItem(mk);var valid=${VALID_THEMES_JSON};var supportsLight=${SUPPORTS_LIGHT_JSON};if(t==="solarized-dark"){t="solarized";if(!m)m="dark";localStorage.setItem(tk,t);localStorage.setItem(mk,m);}else if(t==="solarized-light"){t="solarized";m="light";localStorage.setItem(tk,t);localStorage.setItem(mk,m);}var theme=valid.indexOf(t)>=0?t:"renkon";var mode=m==="system"?(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):m==="light"?"light":"dark";var isDark=mode!=="light"||supportsLight.indexOf(theme)<0;document.documentElement.setAttribute("data-theme",theme);document.documentElement.classList.toggle("dark",isDark);document.documentElement.style.colorScheme=isDark?"dark":"light";}catch(e){document.documentElement.setAttribute("data-theme","renkon");document.documentElement.classList.add("dark");document.documentElement.style.colorScheme="dark";}})();`;
