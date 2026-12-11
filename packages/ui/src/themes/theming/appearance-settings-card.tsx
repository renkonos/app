"use client";

import { LayoutGrid, Palette, RectangleHorizontal } from "lucide-react";
import { useTheme } from "next-themes";
import * as React from "react";
import {
  SegmentedControl,
  type SegmentedControlOption,
} from "../../components/segmented-control";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../components/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "../../components/ui/field";
import { ColorModeSegmentedControl } from "./color-mode-segmented-control";
import {
  type ColorMode,
  DASHBOARD_THEME_OPTIONS,
  type DashboardThemeId,
  isDashboardThemeId,
} from "./dashboard-theme";
import { useColorMode } from "./dashboard-theme-provider";
import { ThemeOptionCard } from "./theme-option-card";
import {
  DEFAULT_THEME_PREVIEW_SIZE,
  readThemePreviewSize,
  type ThemePreviewSize,
  writeThemePreviewSize,
} from "./theme-preview-preference";

const PREVIEW_SIZE_OPTIONS: readonly SegmentedControlOption<ThemePreviewSize>[] =
  [
    { value: "compact", label: "Compact", icon: LayoutGrid },
    { value: "expanded", label: "Expanded", icon: RectangleHorizontal },
  ];

type ColorModeFieldProps = {
  colorMode: ColorMode;
  supportsLight: boolean;
  mounted: boolean;
  onChange: (mode: ColorMode) => void;
};

type ThemeGridFieldProps = {
  activeTheme: DashboardThemeId;
  effectiveColorMode: "dark" | "light";
  mounted: boolean;
  previewSize: ThemePreviewSize;
  onSelect: (id: DashboardThemeId) => void;
};

const SIGNATURE_THEMES = DASHBOARD_THEME_OPTIONS.filter(
  (o) => o.group === "signature",
);
const CLASSIC_THEMES = DASHBOARD_THEME_OPTIONS.filter(
  (o) => o.group === "classic",
);

const ColorModeField = ({
  colorMode,
  supportsLight,
  mounted,
  onChange,
}: ColorModeFieldProps) => (
  <Field>
    <FieldLabel className="font-mono text-[11px] uppercase tracking-widest">
      Color mode
    </FieldLabel>
    <FieldContent>
      <ColorModeSegmentedControl
        value={colorMode}
        supportsLight={supportsLight}
        onChange={onChange}
        showLabels
        disabled={!mounted}
        className="w-full max-w-xs"
      />
      <FieldDescription className="text-xs">
        Every palette includes dark and light OKLCH ramps, or follows your OS.
      </FieldDescription>
    </FieldContent>
  </Field>
);

const ThemeGridField = ({
  activeTheme,
  effectiveColorMode,
  mounted,
  previewSize,
  onSelect,
}: ThemeGridFieldProps) => (
  <Field>
    <FieldLabel className="font-mono text-[11px] uppercase tracking-widest">
      Theme
    </FieldLabel>
    <FieldContent className="flex flex-col gap-5">
      <fieldset
        className="flex flex-col gap-5 border-0 p-0"
        disabled={!mounted}
      >
        <legend className="sr-only">Dashboard color theme</legend>
        <div className="flex flex-col gap-2.5">
          <span className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
            Signature (Japandi)
          </span>
          <div className="grid gap-3 sm:grid-cols-2">
            {SIGNATURE_THEMES.map((option) => (
              <ThemeOptionCard
                key={option.id}
                option={option}
                selected={activeTheme === option.id}
                disabled={!mounted}
                previewSize={previewSize}
                mode={effectiveColorMode}
                onSelect={() => onSelect(option.id)}
              />
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-2.5">
          <span className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
            Classic Editor
          </span>
          <div className="grid gap-3 sm:grid-cols-2">
            {CLASSIC_THEMES.map((option) => (
              <ThemeOptionCard
                key={option.id}
                option={option}
                selected={activeTheme === option.id}
                disabled={!mounted}
                previewSize={previewSize}
                mode={effectiveColorMode}
                onSelect={() => onSelect(option.id)}
              />
            ))}
          </div>
        </div>
      </fieldset>
      <FieldDescription className="text-xs">
        Toggle preview size to compare palettes as thumbnails or larger console
        mocks. Choice is remembered in this browser.
      </FieldDescription>
    </FieldContent>
  </Field>
);

export function AppearanceSettingsCard() {
  const { theme, setTheme } = useTheme();
  const { colorMode, effectiveColorMode, setColorMode, supportsLight } =
    useColorMode();
  const [mounted, setMounted] = React.useState(false);
  const [previewSize, setPreviewSize] = React.useState<ThemePreviewSize>(
    DEFAULT_THEME_PREVIEW_SIZE,
  );

  React.useEffect(() => {
    setMounted(true);
    setPreviewSize(readThemePreviewSize());
  }, []);

  const activeTheme: DashboardThemeId =
    mounted && theme && isDashboardThemeId(theme) ? theme : "renkon";

  const handlePreviewSizeChange = (next: ThemePreviewSize) => {
    setPreviewSize(next);
    writeThemePreviewSize(next);
  };

  return (
    <Card className="border-border/50">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Palette className="size-4 text-primary" aria-hidden />
          Appearance
        </CardTitle>
        <CardDescription>
          Palette family and color mode. Saved in this browser only.
        </CardDescription>
        <CardAction>
          <SegmentedControl
            label="Theme preview size"
            value={previewSize}
            options={PREVIEW_SIZE_OPTIONS}
            onChange={handlePreviewSizeChange}
            disabled={!mounted}
            className="w-20"
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <ColorModeField
          colorMode={colorMode}
          supportsLight={supportsLight}
          mounted={mounted}
          onChange={setColorMode}
        />
        <ThemeGridField
          activeTheme={activeTheme}
          effectiveColorMode={effectiveColorMode}
          mounted={mounted}
          previewSize={previewSize}
          onSelect={setTheme}
        />
      </CardContent>
    </Card>
  );
}
