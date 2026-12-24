"use client";

import { Palette } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/utils";
import { ColorModeSegmentedControl } from "./color-mode-segmented-control";
import {
  type ColorMode,
  DASHBOARD_THEME_OPTIONS,
  type DashboardThemeId,
  type DashboardThemeMeta,
  isDashboardThemeId,
} from "./dashboard-theme";
import { useColorMode } from "./dashboard-theme-provider";

type ThemePickerProps = {
  className?: string;
  triggerClassName?: string;
};

type ColorModeMenuProps = {
  colorMode: ColorMode;
  supportsLight: boolean;
  onChange: (mode: ColorMode) => void;
};

type FamilyMenuProps = {
  activeTheme: DashboardThemeId;
  mode: "dark" | "light";
  onChange: (id: DashboardThemeId) => void;
};

type FamilySwatchProps = {
  option: DashboardThemeMeta;
  mode: "dark" | "light";
};

const SIGNATURE_OPTIONS = DASHBOARD_THEME_OPTIONS.filter(
  (o) => o.group === "signature",
);
const CLASSIC_OPTIONS = DASHBOARD_THEME_OPTIONS.filter(
  (o) => o.group === "classic",
);

const resolveActiveTheme = (theme: string | undefined): DashboardThemeId =>
  theme && isDashboardThemeId(theme) ? theme : "renkon";

const ColorModeMenu = ({
  colorMode,
  supportsLight,
  onChange,
}: ColorModeMenuProps) => (
  <DropdownMenuGroup>
    <DropdownMenuLabel>Color mode</DropdownMenuLabel>
    <div className="px-2 pb-1.5">
      <ColorModeSegmentedControl
        value={colorMode}
        supportsLight={supportsLight}
        onChange={onChange}
      />
    </div>
  </DropdownMenuGroup>
);

const FamilySwatch = ({ option, mode }: FamilySwatchProps) => {
  const swatches = mode === "light" ? option.lightSwatches : option.swatches;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span
        className="relative size-6 shrink-0 overflow-hidden rounded-sm border border-border/70"
        style={{ background: swatches[0] }}
        aria-hidden
      >
        <span
          className="absolute left-1 top-1 h-1.5 w-2.5 rounded-[2px]"
          style={{ background: swatches[1] }}
        />
        <span
          className="absolute left-1 bottom-1 h-1.5 w-1.5 rounded-[2px]"
          style={{ background: swatches[2] }}
        />
        <span
          className="absolute bottom-1 right-1 h-1.5 w-2.5 rounded-[2px]"
          style={{ background: swatches[1] }}
        />
      </span>
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm">{option.label}</span>
        <span
          className="truncate text-xs text-muted-foreground"
          title={option.description}
        >
          {option.description}
        </span>
      </div>
    </div>
  );
};

const FamilyMenu = ({ activeTheme, mode, onChange }: FamilyMenuProps) => (
  <DropdownMenuRadioGroup
    value={activeTheme}
    onValueChange={(value) => {
      if (!isDashboardThemeId(value)) return;
      onChange(value);
    }}
  >
    <DropdownMenuGroup>
      <DropdownMenuLabel>Signature</DropdownMenuLabel>
      {SIGNATURE_OPTIONS.map((option) => (
        <DropdownMenuRadioItem key={option.id} value={option.id}>
          <FamilySwatch option={option} mode={mode} />
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuGroup>
    <DropdownMenuSeparator />
    <DropdownMenuGroup>
      <DropdownMenuLabel>Classic</DropdownMenuLabel>
      {CLASSIC_OPTIONS.map((option) => (
        <DropdownMenuRadioItem key={option.id} value={option.id}>
          <FamilySwatch option={option} mode={mode} />
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuGroup>
  </DropdownMenuRadioGroup>
);

export function ThemePicker({ className, triggerClassName }: ThemePickerProps) {
  const { theme, setTheme } = useTheme();
  const { colorMode, effectiveColorMode, setColorMode, supportsLight } =
    useColorMode();
  const activeTheme = resolveActiveTheme(theme);

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className={cn("text-muted-foreground", triggerClassName)}
            aria-label="Select theme"
            title="Theme"
          >
            <Palette className="size-4" aria-hidden />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className={cn("w-56", className)}>
        <ColorModeMenu
          colorMode={colorMode}
          supportsLight={supportsLight}
          onChange={setColorMode}
        />
        <DropdownMenuSeparator />
        <FamilyMenu
          activeTheme={activeTheme}
          mode={effectiveColorMode}
          onChange={setTheme}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
