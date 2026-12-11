"use client";

import { ThemeProvider, useTheme } from "next-themes";
import type * as React from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import {
  applyColorModeToDocument,
  COLOR_MODE_STORAGE_KEY,
  type ColorMode,
  DASHBOARD_THEME_STORAGE_KEY,
  DEFAULT_COLOR_MODE,
  DEFAULT_DASHBOARD_THEME,
  isColorMode,
  isDashboardThemeId,
  resolveEffectiveColorMode,
  themeSupportsLight,
  writeColorMode,
} from "./dashboard-theme";
import { DASHBOARD_THEME_IDS } from "./palettes";

type DashboardThemeProviderProps = {
  children: React.ReactNode;
};

type ColorModeProviderProps = {
  children: React.ReactNode;
};

type ColorModeContextValue = {
  colorMode: ColorMode;
  effectiveColorMode: "dark" | "light";
  setColorMode: (mode: ColorMode) => void;
  supportsLight: boolean;
};

const ColorModeContext = createContext<ColorModeContextValue | null>(null);

export function useColorMode(): ColorModeContextValue {
  const ctx = useContext(ColorModeContext);
  if (!ctx) {
    throw new Error("useColorMode must be used within DashboardThemeProvider");
  }
  return ctx;
}

export const DashboardThemeProvider = ({
  children,
}: DashboardThemeProviderProps) => (
  <ThemeProvider
    attribute="data-theme"
    defaultTheme={DEFAULT_DASHBOARD_THEME}
    themes={[...DASHBOARD_THEME_IDS]}
    storageKey={DASHBOARD_THEME_STORAGE_KEY}
    enableSystem={false}
    // Color mode (`.dark` + color-scheme) is owned by ColorModeProvider.
    // next-themes would otherwise clear inline color-scheme whenever the
    // family id is not literally "light" | "dark", leaving html { color-scheme: dark }.
    enableColorScheme={false}
    disableTransitionOnChange
  >
    <ColorModeProvider>{children}</ColorModeProvider>
  </ThemeProvider>
);

function ColorModeProvider({ children }: ColorModeProviderProps) {
  const { theme } = useTheme();
  const [colorMode, setColorModeState] =
    useState<ColorMode>(DEFAULT_COLOR_MODE);
  const [mounted, setMounted] = useState(false);
  const [systemMode, setSystemMode] = useState<"dark" | "light">("dark");

  useEffect(() => {
    const raw = localStorage.getItem(COLOR_MODE_STORAGE_KEY);
    setColorModeState(isColorMode(raw) ? raw : DEFAULT_COLOR_MODE);
    setMounted(true);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const updateSystemMode = () =>
      setSystemMode(media.matches ? "dark" : "light");
    updateSystemMode();
    media.addEventListener("change", updateSystemMode);
    return () => media.removeEventListener("change", updateSystemMode);
  }, []);

  const family =
    theme && isDashboardThemeId(theme) ? theme : DEFAULT_DASHBOARD_THEME;

  const desiredMode = colorMode === "system" ? systemMode : colorMode;
  const effectiveColorMode = resolveEffectiveColorMode(family, desiredMode);

  // Layout effect so `.dark` lands before paint and before child
  // useEffects that re-resolve canvas colors from CSS variables.
  useLayoutEffect(() => {
    if (!mounted) return;
    applyColorModeToDocument(effectiveColorMode);
  }, [effectiveColorMode, mounted]);

  const setColorMode = useCallback(
    (mode: ColorMode) => {
      setColorModeState(mode);
      writeColorMode(mode);
      // Apply eagerly so MutationObservers / canvas refresh see the
      // new class in the same turn, not after a layout pass.
      const nextDesired = mode === "system" ? systemMode : mode;
      applyColorModeToDocument(resolveEffectiveColorMode(family, nextDesired));
    },
    [family, systemMode],
  );

  const value = useMemo(
    () => ({
      colorMode,
      effectiveColorMode,
      setColorMode,
      supportsLight: themeSupportsLight(family),
    }),
    [colorMode, effectiveColorMode, family, setColorMode],
  );

  return (
    <ColorModeContext.Provider value={value}>
      {children}
    </ColorModeContext.Provider>
  );
}
