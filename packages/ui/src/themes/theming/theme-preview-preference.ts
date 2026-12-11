export type ThemePreviewSize = "compact" | "expanded";

export const THEME_PREVIEW_SIZE_STORAGE_KEY =
  "renkonos-dashboard-theme-preview-size";

export const DEFAULT_THEME_PREVIEW_SIZE: ThemePreviewSize = "expanded";

export const isThemePreviewSize = (value: string): value is ThemePreviewSize =>
  value === "compact" || value === "expanded";

export function readThemePreviewSize(): ThemePreviewSize {
  if (typeof window === "undefined") return DEFAULT_THEME_PREVIEW_SIZE;
  const stored = localStorage.getItem(THEME_PREVIEW_SIZE_STORAGE_KEY);
  return stored && isThemePreviewSize(stored)
    ? stored
    : DEFAULT_THEME_PREVIEW_SIZE;
}

export function writeThemePreviewSize(size: ThemePreviewSize): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(THEME_PREVIEW_SIZE_STORAGE_KEY, size);
}
