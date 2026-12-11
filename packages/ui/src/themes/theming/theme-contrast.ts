import type { OklchStop } from "./oklch-ramp";

/** WCAG 2.x relative luminance of a linear-light sRGB channel. */
const linearizeSrgb = (channel: number): number =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/**
 * OKLCH → linear sRGB (Björn Ottosson OKLab), then WCAG relative luminance.
 * Hue is degrees. Assumes opaque colors.
 */
export const relativeLuminance = ({ l, c, h }: OklchStop): number => {
  const hr = (h * Math.PI) / 180;
  const a = c * Math.cos(hr);
  const b = c * Math.sin(hr);

  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;

  const lCube = l_ ** 3;
  const mCube = m_ ** 3;
  const sCube = s_ ** 3;

  const rLin =
    4.0767416621 * lCube - 3.3077115913 * mCube + 0.2309699292 * sCube;
  const gLin =
    -1.2684380046 * lCube + 2.6097574011 * mCube - 0.3413193965 * sCube;
  const bLin =
    -0.0041960863 * lCube - 0.7034186147 * mCube + 1.707614701 * sCube;

  // Compand to sRGB then re-linearize via the WCAG transfer — keeps us on the
  // same footing as browser contrast checkers that start from display-referred sRGB.
  const toSrgb = (lin: number): number => {
    const x = clamp01(lin);
    return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
  };

  const R = linearizeSrgb(toSrgb(rLin));
  const G = linearizeSrgb(toSrgb(gLin));
  const B = linearizeSrgb(toSrgb(bLin));
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
};

/** WCAG contrast ratio of two colors (order-independent). */
export const contrastRatio = (a: OklchStop, b: OklchStop): number => {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
};

const OKLCH_RE =
  /^oklch\(\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)(?:\s*\/\s*[0-9.]+%?)?\s*\)$/i;

export const parseOklch = (value: string): OklchStop | null => {
  const match = OKLCH_RE.exec(value.trim());
  return !match
    ? null
    : {
        l: Number(match[1]),
        c: Number(match[2]),
        h: Number(match[3]),
      };
};

const VAR_RE = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i;

/**
 * Resolve a palette var value to a concrete OKLCH stop.
 * Follows `var(--token)` indirection against the same vars map.
 */
export const resolveOklch = (
  vars: Record<string, string>,
  token: string,
  seen: Set<string> = new Set(),
): OklchStop | null => {
  const key = token.startsWith("--") ? token : `--${token}`;
  if (seen.has(key)) return null;
  seen.add(key);
  const raw = vars[key];
  if (raw === undefined) return null;
  const direct = parseOklch(raw);
  if (direct) return direct;
  const varMatch = VAR_RE.exec(raw.trim());
  const ref = varMatch?.[1];
  return ref ? resolveOklch(vars, ref, seen) : null;
};

export type ContrastLevel = "AAA" | "AA" | "AA-large" | "fail";

/** Classify a contrast ratio against WCAG 2.x text thresholds. */
export const classifyContrast = (ratio: number): ContrastLevel => {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3) return "AA-large";
  return "fail";
};

export type ContrastPairSpec = {
  name: string;
  fg: string;
  bg: string;
  /** Minimum ratio required (4.5 text, 3 UI). */
  min: number;
  kind: "text" | "ui";
  /**
   * Soft pairs print as WARN and never fail the process (e.g. hairline
   * borders that are intentionally quiet).
   */
  soft?: boolean;
};

/** Semantic pairs that must stay readable in the dashboard. */
export const THEME_CONTRAST_PAIRS: readonly ContrastPairSpec[] = [
  {
    name: "fg/bg",
    fg: "--foreground",
    bg: "--background",
    min: 4.5,
    kind: "text",
  },
  {
    name: "card-fg/card",
    fg: "--card-foreground",
    bg: "--card",
    min: 4.5,
    kind: "text",
  },
  {
    name: "muted-fg/bg",
    fg: "--muted-foreground",
    bg: "--background",
    min: 4.5,
    kind: "text",
  },
  {
    name: "muted-fg/muted",
    fg: "--muted-foreground",
    bg: "--muted",
    min: 4.5,
    kind: "text",
  },
  {
    name: "muted-fg/card",
    fg: "--muted-foreground",
    bg: "--card",
    min: 4.5,
    kind: "text",
  },
  {
    name: "primary-fg/primary",
    fg: "--primary-foreground",
    bg: "--primary",
    min: 4.5,
    kind: "text",
  },
  {
    name: "secondary-fg/secondary",
    fg: "--secondary-foreground",
    bg: "--secondary",
    min: 4.5,
    kind: "text",
  },
  {
    name: "accent-fg/accent",
    fg: "--accent-foreground",
    bg: "--accent",
    min: 4.5,
    kind: "text",
  },
  {
    name: "sidebar-fg/sidebar",
    fg: "--sidebar-foreground",
    bg: "--sidebar",
    min: 4.5,
    kind: "text",
  },
  {
    name: "sidebar-accent-fg/sidebar-accent",
    fg: "--sidebar-accent-foreground",
    bg: "--sidebar-accent",
    min: 4.5,
    kind: "text",
  },
  {
    name: "sidebar-fg/sidebar-accent",
    fg: "--sidebar-foreground",
    bg: "--sidebar-accent",
    min: 4.5,
    kind: "text",
  },
  {
    name: "muted-fg/sidebar",
    fg: "--muted-foreground",
    bg: "--sidebar",
    min: 4.5,
    kind: "text",
  },
  {
    name: "status-bar-fg/status-bar",
    fg: "--status-bar-foreground",
    bg: "--status-bar",
    min: 4.5,
    kind: "text",
  },
  {
    name: "primary/bg (link)",
    fg: "--primary",
    bg: "--background",
    min: 4.5,
    kind: "text",
  },
  {
    name: "primary/card",
    fg: "--primary",
    bg: "--card",
    min: 4.5,
    kind: "text",
  },
  {
    name: "destructive/bg",
    fg: "--destructive",
    bg: "--background",
    min: 4.5,
    kind: "text",
  },
  {
    name: "destructive/card",
    fg: "--destructive",
    bg: "--card",
    min: 4.5,
    kind: "text",
  },
  {
    name: "destructive-fg/destructive",
    fg: "--destructive-foreground",
    bg: "--destructive",
    min: 4.5,
    kind: "text",
  },
  {
    name: "status-healthy/bg",
    fg: "--status-healthy",
    bg: "--background",
    min: 3,
    kind: "ui",
  },
  {
    name: "status-active/bg",
    fg: "--status-active",
    bg: "--background",
    min: 3,
    kind: "ui",
  },
  {
    name: "input/bg",
    fg: "--input",
    bg: "--background",
    min: 3,
    kind: "ui",
  },
  {
    name: "border/bg",
    fg: "--border",
    bg: "--background",
    min: 3,
    kind: "ui",
    // Hairlines are intentionally quiet; report as WARN, never fail the gate.
    soft: true,
  },
  {
    name: "sidebar-border/sidebar",
    fg: "--sidebar-border",
    bg: "--sidebar",
    min: 3,
    kind: "ui",
    soft: true,
  },
];

export type PairResult = {
  name: string;
  kind: "text" | "ui";
  ratio: number;
  min: number;
  level: ContrastLevel;
  ok: boolean;
  soft: boolean;
};

export const auditContrastPairs = (
  vars: Record<string, string>,
  pairs: readonly ContrastPairSpec[] = THEME_CONTRAST_PAIRS,
): PairResult[] =>
  pairs.flatMap((pair) => {
    const fg = resolveOklch(vars, pair.fg);
    const bg = resolveOklch(vars, pair.bg);
    if (!fg || !bg) return [];
    const ratio = contrastRatio(fg, bg);
    return [
      {
        name: pair.name,
        kind: pair.kind,
        ratio,
        min: pair.min,
        level: classifyContrast(ratio),
        ok: ratio + 1e-9 >= pair.min,
        soft: pair.soft === true,
      },
    ];
  });

export type WeightNote = {
  code: string;
  message: string;
};

const NEUTRAL_STEPS = [
  950, 900, 850, 800, 750, 700, 650, 600, 500, 400, 300, 200,
] as const;

type NeutralStop = { step: number; l: number; c: number };

type NestedSurfaceSpec = {
  code: string;
  surface: string;
  ground: string;
  minDelta: number;
};

const NESTED_SURFACES: readonly NestedSurfaceSpec[] = [
  {
    code: "sidebar-accent-flat",
    surface: "--sidebar-accent",
    ground: "--sidebar",
    minDelta: 0.035,
  },
  {
    code: "muted-flat",
    surface: "--muted",
    ground: "--background",
    minDelta: 0.025,
  },
  {
    code: "secondary-flat",
    surface: "--secondary",
    ground: "--background",
    minDelta: 0.025,
  },
];

const auditRampOrder = (
  stops: NeutralStop[],
  mode: "dark" | "light",
): WeightNote[] => {
  const notes: WeightNote[] = [];
  for (let i = 1; i < stops.length; i++) {
    const prev = stops[i - 1];
    const curr = stops[i];
    if (!prev || !curr) continue;
    const delta = curr.l - prev.l;
    // Dark: step↓ → L↑ (950 charcoal → 200 stone).
    // Light: step↓ → L↓ (950 paper → 200 ink) — inverted naming.
    const ordered = mode === "dark" ? delta > 0 : delta < 0;
    const abs = Math.abs(delta);
    if (!ordered) {
      notes.push({
        code: "ramp-order",
        message: `neutral-${prev.step}→${curr.step}: L goes the wrong way for ${mode} (${prev.l.toFixed(3)} → ${curr.l.toFixed(3)})`,
      });
    } else if (abs < 0.025) {
      notes.push({
        code: "ramp-tight",
        message: `neutral-${prev.step}→${curr.step}: |ΔL|=${abs.toFixed(3)} (<0.025) — weak step separation`,
      });
    }
  }
  return notes;
};

const auditCardVsBackground = (
  bg: OklchStop,
  card: OklchStop,
  mode: "dark" | "light",
): WeightNote[] => {
  const d = card.l - bg.l;
  if (Math.abs(d) < 0.02) {
    return [
      {
        code: "surface-flat",
        message: `card≈background (ΔL=${d.toFixed(3)}) — panels may lack visual weight`,
      },
    ];
  }
  if (d < 0) {
    return [
      {
        code: "surface-sunken",
        message: `card darker than background in ${mode} mode (ΔL=${d.toFixed(3)})`,
      },
    ];
  }
  return [];
};

const auditSidebarVsBackground = (
  bg: OklchStop,
  sidebar: OklchStop,
  mode: "dark" | "light",
): WeightNote[] => {
  // shadcn light: sidebar recessed. Dark: sidebar raised with card.
  const d = sidebar.l - bg.l;
  if (Math.abs(d) < 0.02) {
    return [
      {
        code: "sidebar-flat",
        message: `sidebar≈background (ΔL=${d.toFixed(3)}) — chrome may not separate`,
      },
    ];
  }
  if (mode === "light" && d > 0) {
    return [
      {
        code: "sidebar-raised",
        message: `sidebar lighter than background in light mode (ΔL=${d.toFixed(3)})`,
      },
    ];
  }
  if (mode === "dark" && d < 0) {
    return [
      {
        code: "sidebar-sunken",
        message: `sidebar darker than background in dark mode (ΔL=${d.toFixed(3)})`,
      },
    ];
  }
  return [];
};

const auditNestedSurfaces = (vars: Record<string, string>): WeightNote[] => {
  const notes: WeightNote[] = [];
  for (const nest of NESTED_SURFACES) {
    const surface = resolveOklch(vars, nest.surface);
    const ground = resolveOklch(vars, nest.ground);
    if (!surface || !ground) continue;
    const d = Math.abs(surface.l - ground.l);
    if (d < nest.minDelta) {
      notes.push({
        code: nest.code,
        message: `${nest.surface} on ${nest.ground}: ΔL=${d.toFixed(3)} (<${nest.minDelta}) — inset may disappear`,
      });
    }
  }
  return notes;
};

/**
 * Visual-weight checks on the resolved neutral ramp and surface deltas.
 * `mode` picks expected L direction (dark: higher step → lower L).
 */
export const auditVisualWeight = (
  vars: Record<string, string>,
  mode: "dark" | "light",
): WeightNote[] => {
  const stops = NEUTRAL_STEPS.flatMap((step) => {
    const stop = resolveOklch(vars, `--neutral-${step}`);
    return stop ? [{ step, l: stop.l, c: stop.c }] : [];
  });

  const bg = resolveOklch(vars, "--background");
  const card = resolveOklch(vars, "--card");
  const sidebar = resolveOklch(vars, "--sidebar");

  return [
    ...auditRampOrder(stops, mode),
    ...(bg && card ? auditCardVsBackground(bg, card, mode) : []),
    ...(bg && sidebar ? auditSidebarVsBackground(bg, sidebar, mode) : []),
    ...auditNestedSurfaces(vars),
  ];
};
