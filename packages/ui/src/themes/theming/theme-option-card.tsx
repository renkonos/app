"use client";

import { cn } from "../../lib/utils";
import type { DashboardThemeMeta } from "./dashboard-theme";
import {
  ThemeOptionCopy,
  ThemeOptionPreviewPane,
} from "./theme-option-card-parts";
import type { ThemePreviewSize } from "./theme-preview-preference";

const THEME_BADGE: Partial<Record<DashboardThemeMeta["id"], string>> = {
  renkon: "Default",
};

type ThemeOptionCardProps = {
  option: DashboardThemeMeta;
  selected: boolean;
  disabled: boolean;
  previewSize: ThemePreviewSize;
  mode?: "dark" | "light";
  onSelect: () => void;
};

export function ThemeOptionCard({
  option,
  selected,
  disabled,
  previewSize,
  mode = "dark",
  onSelect,
}: ThemeOptionCardProps) {
  const inputId = `dashboard-theme-${option.id}`;
  const badge = THEME_BADGE[option.id];
  const compact = previewSize === "compact";
  const swatches = mode === "light" ? option.lightSwatches : option.swatches;

  return (
    <div className="relative">
      <input
        type="radio"
        id={inputId}
        name="dashboard-theme"
        value={option.id}
        checked={selected}
        disabled={disabled}
        onChange={onSelect}
        className="peer sr-only"
      />
      <label
        htmlFor={inputId}
        className={cn(
          "group flex w-full cursor-pointer overflow-hidden rounded-xl border transition-all duration-200",
          compact ? "flex-row items-stretch gap-3 p-2.5" : "flex-col gap-3 p-3",
          "border-border/60 bg-card/80",
          "hover:border-primary/35 hover:bg-card hover:shadow-sm",
          "peer-focus-visible:border-ring peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50",
          "peer-checked:border-primary/45 peer-checked:bg-primary/4 peer-checked:shadow-md",
          "peer-checked:ring-1 peer-checked:ring-primary/25",
          disabled && "cursor-not-allowed opacity-60",
        )}
      >
        <ThemeOptionPreviewPane
          swatches={swatches}
          selected={selected}
          previewSize={previewSize}
          compact={compact}
          mode={mode}
          badge={badge}
        />
        <ThemeOptionCopy
          option={option}
          swatches={swatches}
          compact={compact}
          badge={badge}
        />
      </label>
    </div>
  );
}
