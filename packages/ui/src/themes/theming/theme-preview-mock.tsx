import { cn } from "../../lib/utils";
import type { DashboardThemeMeta } from "./dashboard-theme";
import type { ThemePreviewSize } from "./theme-preview-preference";

type ThemePreviewMockProps = {
  swatches: DashboardThemeMeta["swatches"];
  selected: boolean;
  size: ThemePreviewSize;
  mode?: "dark" | "light";
};

type PreviewVars = {
  "--preview-bg": string;
  "--preview-primary": string;
  "--preview-accent": string;
};

const previewVars = (
  swatches: DashboardThemeMeta["swatches"],
): PreviewVars => ({
  "--preview-bg": swatches[0],
  "--preview-primary": swatches[1],
  "--preview-accent": swatches[2],
});

type ThemePreviewFrameProps = {
  vars: PreviewVars;
  selected: boolean;
  mode: "dark" | "light";
};

const previewTone = (mode: "dark" | "light") =>
  mode === "light"
    ? {
        vignette: "from-black/3 via-transparent to-black/10",
        sheen: "from-white/40 to-transparent",
        bottomFade: "from-black/10 to-transparent",
        border: "border-black/12",
        borderSoft: "border-black/10",
        dotStrong: "bg-black/30",
        dotMid: "bg-black/22",
        dotSoft: "bg-black/14",
        lineStrong: "bg-black/22",
        lineMid: "bg-black/16",
        lineSoft: "bg-black/12",
        lineFaint: "bg-black/8",
        panel: "bg-black/5",
        panelDeep: "bg-black/8",
        sidebar: "bg-black/6",
        chip: "border-black/15 bg-black/6",
      }
    : {
        vignette: "from-black/10 via-transparent to-black/42",
        sheen: "from-white/12 to-transparent",
        bottomFade: "from-black/50 to-transparent",
        border: "border-white/12",
        borderSoft: "border-white/10",
        dotStrong: "bg-white/35",
        dotMid: "bg-white/25",
        dotSoft: "bg-white/16",
        lineStrong: "bg-white/24",
        lineMid: "bg-white/18",
        lineSoft: "bg-white/14",
        lineFaint: "bg-white/10",
        panel: "bg-black/20",
        panelDeep: "bg-black/24",
        sidebar: "bg-black/28",
        chip: "border-white/15 bg-white/8",
      };

const CompactThemePreview = ({
  vars,
  selected,
  mode,
}: ThemePreviewFrameProps) => {
  const tone = previewTone(mode);
  return (
    <div
      aria-hidden
      className={cn(
        "relative h-14 w-full overflow-hidden rounded-md border border-border/55",
        "bg-(--preview-bg) shadow-[inset_0_1px_0_oklch(1_0_0/0.08),inset_0_-1px_0_oklch(0_0_0/0.16)]",
        "transition-[box-shadow] duration-200",
        selected &&
          "shadow-[inset_0_1px_0_oklch(1_0_0/0.1),0_6px_20px_oklch(0_0_0/0.24)]",
      )}
      style={vars as React.CSSProperties}
    >
      <div className={cn("absolute inset-0 bg-linear-to-r", tone.vignette)} />
      <div
        className={cn(
          "absolute inset-x-0 top-0 h-4 bg-linear-to-b",
          tone.sheen,
        )}
      />
      <div className="relative grid h-full grid-rows-[1.1rem_1fr]">
        <div
          className={cn("flex items-center gap-1 border-b px-2", tone.border)}
        >
          <span className={cn("size-1 rounded-full", tone.dotStrong)} />
          <span className={cn("size-1 rounded-full", tone.dotMid)} />
          <span className={cn("size-1 rounded-full", tone.dotSoft)} />
          <span
            className="ml-auto h-1 w-6 rounded-full"
            style={{ backgroundColor: "var(--preview-accent)" }}
          />
        </div>
        <div className="grid grid-cols-[1fr_0.8fr] gap-1.5 px-2 py-1.5">
          <div
            className={cn("rounded-sm border p-1", tone.borderSoft, tone.panel)}
          >
            <div
              className="h-1 w-2/3 rounded-full"
              style={{ backgroundColor: "var(--preview-primary)" }}
            />
            <div
              className={cn("mt-1 h-0.5 w-full rounded-full", tone.lineMid)}
            />
            <div
              className={cn("mt-0.5 h-0.5 w-4/5 rounded-full", tone.lineSoft)}
            />
          </div>
          <div
            className={cn(
              "rounded-sm border p-1",
              tone.borderSoft,
              tone.panelDeep,
            )}
          >
            <div className="flex h-full items-end gap-0.5">
              <span className={cn("h-1.5 w-1 rounded-[2px]", tone.lineMid)} />
              <span
                className="h-2.5 w-1 rounded-[2px]"
                style={{ backgroundColor: "var(--preview-primary)" }}
              />
              <span className={cn("h-1 w-1 rounded-[2px]", tone.lineSoft)} />
              <span
                className="h-2 w-1 rounded-[2px]"
                style={{ backgroundColor: "var(--preview-accent)" }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

type PreviewTone = ReturnType<typeof previewTone>;

type ExpandedPreviewBodyProps = {
  tone: PreviewTone;
};

const ExpandedPreviewBody = ({ tone }: ExpandedPreviewBodyProps) => (
  <div className="relative grid h-[calc(100%-1.5rem)] grid-cols-[34%_1fr]">
    <div className={cn("border-r p-2.5", tone.border, tone.sidebar)}>
      <div className={cn("h-1.5 w-4/5 rounded-full", tone.lineStrong)} />
      <div
        className="mt-1.5 h-2.5 w-full rounded-md shadow-sm"
        style={{ backgroundColor: "var(--preview-primary)" }}
      />
      <div className={cn("mt-2.5 h-1 w-3/4 rounded-full", tone.lineMid)} />
      <div className={cn("mt-1.5 h-1 w-2/3 rounded-full", tone.lineSoft)} />
      <div className={cn("mt-1.5 h-1 w-1/2 rounded-full", tone.lineFaint)} />
      <div className="mt-3 grid grid-cols-2 gap-1">
        <span className={cn("h-4 rounded-sm border", tone.chip)} />
        <span
          className="h-4 rounded-sm"
          style={{ backgroundColor: "var(--preview-accent)" }}
        />
      </div>
    </div>

    <div className="grid grid-rows-[1fr_auto] gap-2.5 p-2.5">
      <div className="grid grid-cols-[1fr_0.75fr] gap-2">
        <div className={cn("rounded-md border p-2", tone.border, tone.panel)}>
          <div className={cn("h-1.5 w-1/2 rounded-full", tone.lineMid)} />
          <div className="mt-2 flex h-7 items-end gap-1">
            <span className={cn("h-4 w-1.5 rounded-[2px]", tone.lineMid)} />
            <span
              className="h-6 w-1.5 rounded-[2px]"
              style={{ backgroundColor: "var(--preview-primary)" }}
            />
            <span className={cn("h-3 w-1.5 rounded-[2px]", tone.lineSoft)} />
            <span
              className="h-5 w-1.5 rounded-[2px]"
              style={{ backgroundColor: "var(--preview-accent)" }}
            />
          </div>
        </div>
        <div
          className={cn("rounded-md border p-2", tone.border, tone.panelDeep)}
        >
          <div className={cn("h-1.5 w-2/3 rounded-full", tone.lineMid)} />
          <div
            className={cn("mt-2 h-1.5 w-full rounded-full", tone.lineSoft)}
          />
          <div
            className={cn("mt-1.5 h-1.5 w-4/5 rounded-full", tone.lineSoft)}
          />
          <div
            className={cn("mt-1.5 h-1.5 w-3/5 rounded-full", tone.lineFaint)}
          />
        </div>
      </div>
      <div
        className={cn(
          "flex items-center gap-1.5 rounded-md border px-2 py-1.5",
          tone.border,
          tone.panel,
        )}
      >
        <span className={cn("h-2 w-10 rounded-full", tone.lineMid)} />
        <span className={cn("h-2 w-8 rounded-full", tone.lineSoft)} />
        <span
          className="ml-auto h-2.5 w-12 rounded-full"
          style={{ backgroundColor: "var(--preview-primary)" }}
        />
      </div>
    </div>
  </div>
);

const ExpandedThemePreview = ({
  vars,
  selected,
  mode,
}: ThemePreviewFrameProps) => {
  const tone = previewTone(mode);
  return (
    <div
      aria-hidden
      className={cn(
        "relative aspect-video overflow-hidden rounded-md border border-border/55",
        "bg-(--preview-bg) shadow-[inset_0_1px_0_oklch(1_0_0/0.1),inset_0_-1px_0_oklch(0_0_0/0.18)]",
        "transition-[box-shadow] duration-200",
        selected &&
          "shadow-[inset_0_1px_0_oklch(1_0_0/0.12),0_9px_30px_oklch(0_0_0/0.24)]",
      )}
      style={vars as React.CSSProperties}
    >
      <div className={cn("absolute inset-0 bg-linear-to-br", tone.vignette)} />
      <div
        className={cn(
          "absolute inset-x-0 top-0 h-8 bg-linear-to-b",
          tone.sheen,
        )}
      />

      <div
        className={cn(
          "relative flex h-6 items-center gap-1 border-b px-2.5",
          tone.border,
        )}
      >
        <span className={cn("size-2 rounded-full", tone.dotMid)} />
        <span className={cn("size-2 rounded-full", tone.dotSoft)} />
        <span className={cn("size-2 rounded-full", tone.lineFaint)} />
        <span className={cn("ml-1 h-1.5 w-16 rounded-full", tone.lineSoft)} />
        <span
          className="ml-auto h-1.5 w-8 rounded-full"
          style={{ backgroundColor: "var(--preview-accent)" }}
        />
      </div>

      <ExpandedPreviewBody tone={tone} />

      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 h-9 bg-linear-to-t",
          tone.bottomFade,
        )}
      />
    </div>
  );
};

/** Memory-console chrome from palette swatches; compact or expanded layout. */
export function ThemePreviewMock({
  swatches,
  selected,
  size,
  mode = "dark",
}: ThemePreviewMockProps) {
  const vars = previewVars(swatches);

  return size === "compact" ? (
    <CompactThemePreview vars={vars} selected={selected} mode={mode} />
  ) : (
    <ExpandedThemePreview vars={vars} selected={selected} mode={mode} />
  );
}
