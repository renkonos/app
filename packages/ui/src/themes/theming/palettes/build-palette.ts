import {
  formatOklch,
  type OklchRamp,
  type OklchStop,
  type RampStep,
  rampVars,
  requireRampStop,
} from "../oklch-ramp";
import type { ThemeModePalette, ThemePaletteVars } from "./types";

const bodyGradientTop = (stop: OklchStop, alpha: number): string =>
  `${formatOklch(stop)} / ${alpha}`;

type SurfaceMode = "dark" | "light";

/**
 * Surface stack:
 *
 * Light — soft paper ground (900); crisp elevated card/popover (950);
 *         recessed sidebar (850), muted/secondary/accent (800), sidebar-accent (750).
 * Dark  — ground deepest (900); card/popover/sidebar raised together (850);
 *         muted/accent further up (750).
 *
 * Neutral steps are mode-mirrored (high step = dark in dark ramps, light in light).
 */
const surfaceTokens = (
  mode: SurfaceMode,
  n: (step: RampStep) => string,
): Pick<
  ThemePaletteVars,
  | "--background"
  | "--card"
  | "--popover"
  | "--secondary"
  | "--muted"
  | "--accent"
  | "--border"
  | "--input"
  | "--sidebar"
  | "--sidebar-accent"
> =>
  mode === "light"
    ? {
        "--background": n(900),
        "--card": n(950),
        "--popover": n(950),
        "--secondary": n(800),
        "--muted": n(800),
        "--accent": n(800),
        "--border": n(700),
        "--input": n(600),
        "--sidebar": n(850),
        "--sidebar-accent": n(750),
      }
    : {
        "--background": n(900),
        "--card": n(850),
        "--popover": n(850),
        "--secondary": n(800),
        "--muted": n(750),
        "--accent": n(750),
        "--border": n(650),
        "--input": n(600),
        "--sidebar": n(850),
        "--sidebar-accent": n(750),
      };

type ChartTokens = {
  chart1?: OklchStop;
  chart2?: OklchStop;
  chart5: OklchStop;
};

type StatusBarTokens = {
  bg: OklchStop;
  fg: OklchStop;
};

function mapTokens(
  mode: SurfaceMode,
  charts: ChartTokens,
  statusBar?: StatusBarTokens,
): ThemePaletteVars {
  const n = (step: RampStep) => `var(--neutral-${step})`;
  const p = (step: RampStep) => `var(--primary-${step})`;
  const d = (step: RampStep) => `var(--danger-${step})`;
  const w = (step: RampStep) => `var(--warning-${step})`;
  const h = (step: RampStep) => `var(--healthy-${step})`;

  return {
    ...surfaceTokens(mode, n),
    "--foreground": n(200),
    "--card-foreground": n(200),
    "--popover-foreground": n(200),
    "--primary": p(500),
    "--primary-foreground": n(950),
    "--secondary-foreground": n(300),
    // n500→n400: muted-fg on muted surfaces was landing ~4.0:1 (AA-large only).
    "--muted-foreground": n(400),
    "--accent-foreground": n(200),
    "--destructive": d(500),
    "--destructive-foreground": n(950),
    // Sidebar edge aliases border so chrome tone stays one knob.
    "--ring": p(500),
    "--status-healthy": h(500),
    "--status-active": w(500),
    "--maple-seal": d(500),
    "--chart-1": charts.chart1 ? formatOklch(charts.chart1) : p(500),
    "--chart-2": charts.chart2 ? formatOklch(charts.chart2) : h(500),
    "--chart-3": w(500),
    "--chart-4": d(500),
    "--chart-5": formatOklch(charts.chart5),
    "--sidebar-foreground": n(200),
    "--sidebar-primary": p(500),
    "--sidebar-primary-foreground": n(950),
    "--sidebar-accent-foreground": n(200),
    "--sidebar-border": "var(--border)",
    "--sidebar-ring": p(500),
    "--status-bar": statusBar ? formatOklch(statusBar.bg) : "var(--sidebar)",
    "--status-bar-foreground": statusBar
      ? formatOklch(statusBar.fg)
      : "var(--muted-foreground)",
  };
}

export type BuildModePaletteInput = {
  neutral: OklchRamp;
  primary: OklchRamp;
  danger: OklchRamp;
  warning: OklchRamp;
  healthy: OklchRamp;
  charts: ChartTokens;
  statusBar?: StatusBarTokens;
  gradientStop: OklchStop;
  gradientAlpha: number;
  swatchWarningOrHealthy: "warning" | "healthy";
};

/** Build one mode's OKLCH vars + swatches (dark or light lightness scale). */
export function buildModePalette(
  definition: BuildModePaletteInput,
): ThemeModePalette {
  const {
    neutral,
    primary,
    danger,
    warning,
    healthy,
    charts,
    statusBar,
    gradientStop,
    gradientAlpha,
    swatchWarningOrHealthy,
  } = definition;

  // Light ramps put high L on high steps; dark ramps invert.
  const mode: SurfaceMode =
    requireRampStop(neutral, 900).l > 0.5 ? "light" : "dark";

  const vars = {
    ...rampVars("neutral", neutral),
    ...rampVars("primary", primary),
    ...rampVars("danger", danger),
    ...rampVars("warning", warning),
    ...rampVars("healthy", healthy),
    "--body-gradient-top": bodyGradientTop(gradientStop, gradientAlpha),
    ...mapTokens(mode, charts, statusBar),
  };

  const accentSwatch = swatchWarningOrHealthy === "warning" ? warning : healthy;
  const groundStep: RampStep = 900;

  return {
    bodyGradientTop: vars["--body-gradient-top"],
    swatches: [
      formatOklch(requireRampStop(neutral, groundStep)),
      formatOklch(requireRampStop(primary, 500)),
      formatOklch(requireRampStop(accentSwatch, 500)),
    ],
    vars,
  };
}
