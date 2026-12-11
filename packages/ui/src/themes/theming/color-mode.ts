import {
  type DashboardThemeId,
  themeSupportsLight,
} from "../dashboard-theme-ids";

export const COLOR_MODE_STORAGE_KEY = "renkonos-color-mode";

export type ColorMode = "dark" | "light" | "system";

export const DEFAULT_COLOR_MODE: ColorMode = "dark";

export const isColorMode = (
  value: string | null | undefined,
): value is ColorMode =>
  value === "dark" || value === "light" || value === "system";

export const getSystemColorMode = (): "dark" | "light" => {
  if (typeof window === "undefined" || !window.matchMedia) return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
};

/** Effective mode: dark-only families always resolve to dark. */
export const resolveEffectiveColorMode = (
  family: DashboardThemeId,
  preferred: ColorMode,
): "dark" | "light" => {
  const desired = preferred === "system" ? getSystemColorMode() : preferred;
  return desired === "light" && themeSupportsLight(family) ? "light" : "dark";
};

export const readColorMode = (): ColorMode => {
  if (typeof localStorage === "undefined") return DEFAULT_COLOR_MODE;
  const raw = localStorage.getItem(COLOR_MODE_STORAGE_KEY);
  return isColorMode(raw) ? raw : DEFAULT_COLOR_MODE;
};

export const writeColorMode = (mode: ColorMode): void => {
  localStorage.setItem(COLOR_MODE_STORAGE_KEY, mode);
};

export const applyColorModeToDocument = (mode: "dark" | "light"): void => {
  const isDark = mode === "dark";
  document.documentElement.classList.toggle("dark", isDark);
  document.documentElement.style.colorScheme = isDark ? "dark" : "light";
};
