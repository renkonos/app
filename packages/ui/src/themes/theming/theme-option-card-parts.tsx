import { Check } from "lucide-react";
import { cn } from "../../lib/utils";
import type { DashboardThemeMeta } from "./dashboard-theme";
import { ThemePreviewMock } from "./theme-preview-mock";
import type { ThemePreviewSize } from "./theme-preview-preference";

type ThemeOptionPreviewPaneProps = {
  swatches: DashboardThemeMeta["swatches"];
  selected: boolean;
  previewSize: ThemePreviewSize;
  compact: boolean;
  mode: "dark" | "light";
  badge?: string;
};

export const ThemeOptionPreviewPane = ({
  swatches,
  selected,
  previewSize,
  compact,
  mode,
  badge,
}: ThemeOptionPreviewPaneProps) => (
  <div className={cn("relative shrink-0", compact ? "w-[7.5rem]" : "w-full")}>
    <ThemePreviewMock
      swatches={swatches}
      selected={selected}
      size={previewSize}
      mode={mode}
    />
    <div
      className={cn(
        "pointer-events-none absolute inset-0 rounded-md ring-1 ring-inset transition-opacity duration-200",
        selected ? "opacity-100 ring-primary/35" : "opacity-0 ring-primary/20",
      )}
      aria-hidden
    />
    <span
      className={cn(
        "absolute flex items-center justify-center rounded-full border transition-all duration-200",
        compact ? "top-1 right-1 size-4" : "top-2 right-2 size-5",
        selected
          ? "border-primary bg-primary text-primary-foreground shadow-[0_2px_8px_oklch(0_0_0/0.28)]"
          : "border-border/70 bg-background/80 text-transparent opacity-0 group-hover:opacity-45",
      )}
      aria-hidden
    >
      <Check className={cn(compact ? "size-2.5" : "size-3", "stroke-[2.5]")} />
    </span>
    {badge && !compact && (
      <span className="absolute top-2 left-2 rounded-sm border border-border/60 bg-background/88 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground backdrop-blur-sm">
        {badge}
      </span>
    )}
  </div>
);

type ThemeOptionCopyProps = {
  option: DashboardThemeMeta;
  swatches: DashboardThemeMeta["swatches"];
  compact: boolean;
  badge?: string;
};

export const ThemeOptionCopy = ({
  option,
  swatches,
  compact,
  badge,
}: ThemeOptionCopyProps) => (
  <div
    className={cn(
      "min-w-0",
      compact
        ? "flex flex-1 flex-col justify-center gap-1 py-0.5"
        : "space-y-2 px-0.5",
    )}
  >
    <div className="flex items-center justify-between gap-2">
      <span
        className={cn(
          "font-display font-medium tracking-tight",
          compact ? "text-sm leading-tight" : "text-sm",
        )}
      >
        {option.label}
        {badge && compact && (
          <span className="ml-1.5 font-mono text-[9px] font-normal uppercase tracking-wider text-muted-foreground">
            {badge}
          </span>
        )}
      </span>
      <div className="flex shrink-0 gap-1" aria-hidden>
        {swatches.map((color) => (
          <span
            key={color}
            className={cn(
              "rounded-full border border-border/60 shadow-sm ring-1 ring-black/12",
              compact ? "size-2.5" : "size-3",
            )}
            style={{ backgroundColor: color }}
          />
        ))}
      </div>
    </div>
    <p
      className={cn(
        "text-muted-foreground",
        compact
          ? "line-clamp-2 text-[11px] leading-snug"
          : "text-xs leading-relaxed",
      )}
    >
      {option.description}
    </p>
  </div>
);
