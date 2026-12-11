/** OKLCH ramp step names (Tailwind-like scale). */
export type RampStep =
  | 50
  | 100
  | 200
  | 300
  | 400
  | 500
  | 600
  | 650
  | 700
  | 750
  | 800
  | 850
  | 900
  | 950;

export type OklchStop = {
  l: number;
  c: number;
  h: number;
};

export type OklchRamp = Partial<Record<RampStep, OklchStop>>;

export type AccentRampStop = {
  l: number;
  c?: number;
};

export type AccentRampStops = Partial<Record<RampStep, AccentRampStop>>;

export function requireRampStop(ramp: OklchRamp, step: RampStep): OklchStop {
  const stop = ramp[step];
  if (stop === undefined) {
    throw new Error(`Missing OKLCH ramp stop: ${step}`);
  }
  return stop;
}

export const formatOklch = ({ l, c, h }: OklchStop): string =>
  `oklch(${round(l)} ${round(c)} ${round(h)})`;

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Build CSS custom properties `--{prefix}-{step}` from a ramp definition. */
export function rampVars(
  prefix: string,
  ramp: OklchRamp,
): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [step, stop] of Object.entries(ramp)) {
    if (stop === undefined) continue;
    vars[`--${prefix}-${step}`] = formatOklch(stop);
  }
  return vars;
}

/**
 * Neutral surface ramp: shared hue, chroma tapers above L=0.96 so pure-white
 * elevated cards stay crisp while paper grounds (0.92–0.96) hold their tint.
 */
export function neutralRamp(
  hue: number,
  baseChroma: number,
  lightness: Partial<Record<RampStep, number>>,
): OklchRamp {
  const ramp: OklchRamp = {};
  for (const [step, l] of Object.entries(lightness)) {
    const stepNum = Number(step) as RampStep;
    const c =
      l > 0.96
        ? Math.max(0.002, baseChroma * Math.max(0.15, (1 - l) / 0.04))
        : l > 0.85
          ? Math.max(0.004, baseChroma * 0.88)
          : Math.max(0.004, baseChroma + (l - 0.5) * 0.006);
    ramp[stepNum] = { l, c, h: hue };
  }
  return ramp;
}

/**
 * Accent ramp: fixed hue; chroma peaks near mid-lightness unless overridden per stop.
 */
export function accentRamp(
  hue: number,
  peakChroma: number,
  stops: AccentRampStops,
): OklchRamp {
  const ramp: OklchRamp = {};
  for (const [step, spec] of Object.entries(stops)) {
    if (spec === undefined) continue;
    const stepNum = Number(step) as RampStep;
    const c =
      spec.c ??
      Math.max(0.04, peakChroma * (1 - Math.abs(spec.l - 0.68) * 0.85));
    ramp[stepNum] = { l: spec.l, c, h: hue };
  }
  return ramp;
}
