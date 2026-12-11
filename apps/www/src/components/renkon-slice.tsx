/**
 * A renkon cross-section drawn from life rather than from the logo: a lumpy
 * outline, uneven teardrop air canals with visible walls, a pored centre and
 * stray vascular pinholes, on starchy ivory flesh with a wet sheen.
 */

const VIEW = 600;
const C = VIEW / 2;

/** Mean slice radius in viewBox units — the sun the ripples leave from. */
export const SLICE_R = 126;

/** Bottom opening as seen from above: canals recede toward the image centre. */
const DEPTH_SCALE = 0.9;

const FLESH = {
  light: "#f3ecdc",
  mid: "#e7dcc3",
  edge: "#cbb995",
  skin: "#8e7652",
  wall: "#cfae78",
  shade: "#6b4a26",
  well: "#5a3615",
  pore: "#8a6c47",
} as const;

type Point = {
  x: number;
  y: number;
};

type Hole = {
  /** Direction from the slice centre, SVG degrees (0 = right, clockwise). */
  deg: number;
  /** Distance from the centre, as a fraction of `SLICE_R`. */
  d: number;
  /** Radial half-length, fraction of `SLICE_R`. */
  a: number;
  /** Tangential half-width, fraction of `SLICE_R`. */
  b: number;
  /** Positive widens the outer end into a teardrop. */
  taper: number;
  /** Phase of the hand-cut wobble on the outline. */
  phase: number;
};

type Pore = {
  x: number;
  y: number;
  r: number;
};

const TAU = Math.PI * 2;
const rad = (deg: number): number => (deg * Math.PI) / 180;
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

const toPath = (points: readonly Point[]): string =>
  `M${points.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join("L")}Z`;

const towardCentre =
  (k: number) =>
  (p: Point): Point => ({
    x: C + (p.x - C) * k,
    y: C + (p.y - C) * k,
  });

/** Never quite round: a few low harmonics and a slight squash. */
const outlinePoint = (t: number): Point => {
  const r =
    SLICE_R *
    (1 +
      0.022 * Math.sin(2 * t + 0.6) +
      0.014 * Math.sin(3 * t + 1.9) +
      0.006 * Math.sin(5 * t + 0.3) +
      0.003 * Math.sin(9 * t + 2.2));
  return { x: C + r * 1.04 * Math.cos(t), y: C + r * 0.98 * Math.sin(t) };
};

const OUTLINE: readonly Point[] = range(180).map((i) =>
  outlinePoint((i / 180) * TAU),
);

const holeCentre = (hole: Hole): Point => ({
  x: C + hole.d * SLICE_R * Math.cos(rad(hole.deg)),
  y: C + hole.d * SLICE_R * Math.sin(rad(hole.deg)),
});

const holePoint =
  (hole: Hole) =>
  (t: number): Point => {
    const centre = holeCentre(hole);
    const wobble = 1 + 0.06 * Math.sin(3 * t + hole.phase);
    const u = hole.a * SLICE_R * Math.cos(t) * wobble;
    const v =
      hole.b * SLICE_R * Math.sin(t) * (1 + hole.taper * Math.cos(t)) * wobble;
    const theta = rad(hole.deg);
    return {
      x: centre.x + u * Math.cos(theta) - v * Math.sin(theta),
      y: centre.y + u * Math.sin(theta) + v * Math.cos(theta),
    };
  };

const holeOutline = (hole: Hole): Point[] =>
  range(72).map((i) => holePoint(hole)((i / 72) * TAU));

/** Read off the photograph: nine canals, no two alike, one gap at ten o'clock. */
const CANALS: readonly Hole[] = [
  { deg: -116, d: 0.55, a: 0.21, b: 0.15, taper: 0.22, phase: 0.4 },
  { deg: -64, d: 0.53, a: 0.16, b: 0.105, taper: 0.25, phase: 1.7 },
  { deg: -10, d: 0.52, a: 0.14, b: 0.19, taper: 0.12, phase: 2.9 },
  { deg: 40, d: 0.6, a: 0.115, b: 0.11, taper: 0.1, phase: 0.9 },
  { deg: 73, d: 0.58, a: 0.16, b: 0.09, taper: 0.28, phase: 2.2 },
  { deg: 99, d: 0.59, a: 0.15, b: 0.088, taper: 0.3, phase: 3.6 },
  { deg: 128, d: 0.55, a: 0.095, b: 0.082, taper: 0.15, phase: 1.1 },
  { deg: 159, d: 0.54, a: 0.14, b: 0.09, taper: 0.24, phase: 4.2 },
  { deg: -161, d: 0.58, a: 0.12, b: 0.098, taper: 0.2, phase: 5.1 },
];

const PITH: readonly Hole[] = [
  { deg: 0, d: 0, a: 0.075, b: 0.066, taper: 0, phase: 0.7 },
  ...[
    [-140, 0.17, 0.026],
    [-78, 0.155, 0.019],
    [-22, 0.18, 0.023],
    [48, 0.165, 0.021],
    [104, 0.175, 0.027],
    [166, 0.15, 0.017],
  ].map(([deg, d, r], i) => ({
    deg,
    d,
    a: r * 1.15,
    b: r,
    taper: 0,
    phase: i * 1.3,
  })),
];

const HOLES: readonly Hole[] = [...CANALS, ...PITH];
const HOLE_PATHS = HOLES.map((hole) => toPath(holeOutline(hole)));
const FLOOR_PATHS = HOLES.map((hole) =>
  toPath(holeOutline(hole).map(towardCentre(DEPTH_SCALE))),
);

/** Deterministic scatter so the pores sit still between renders. */
const seeded = (seed: number) => {
  let s = seed;
  return (): number => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
};

const clearOfHoles = (p: Point): boolean =>
  HOLES.every((hole) => {
    const centre = holeCentre(hole);
    const reach = Math.max(hole.a, hole.b) * SLICE_R * 1.35 + 5;
    return Math.hypot(p.x - centre.x, p.y - centre.y) > reach;
  });

const scatterPore = (next: () => number): Pore => {
  const band = next() < 0.6 ? 0.8 + next() * 0.1 : 0.3 + next() * 0.12;
  const t = next() * TAU;
  return {
    x: C + band * SLICE_R * 1.02 * Math.cos(t),
    y: C + band * SLICE_R * 0.98 * Math.sin(t),
    r: 0.9 + next() * 1.2,
  };
};

const poreSeed = seeded(20261205);

const PORES: readonly Pore[] = range(60)
  .map(() => scatterPore(poreSeed))
  .filter(clearOfHoles)
  .slice(0, 12);

/** Gradients, masks and filters the slice is painted with. */
const SliceDefs = () => (
  <defs>
    <radialGradient id="slice-flesh" cx="44%" cy="40%" r="62%">
      <stop offset="0%" stopColor={FLESH.light} />
      <stop offset="68%" stopColor={FLESH.mid} />
      <stop offset="100%" stopColor={FLESH.edge} />
    </radialGradient>
    <filter id="slice-grain" x="0" y="0" width="100%" height="100%">
      <feTurbulence
        type="fractalNoise"
        baseFrequency="0.9 0.6"
        numOctaves={3}
        seed={7}
      />
      <feColorMatrix
        type="matrix"
        values="0 0 0 0 0.45  0 0 0 0 0.35  0 0 0 0 0.22  1.6 0 0 0 -0.62"
      />
    </filter>
    <filter id="slice-soft" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="2.4" />
    </filter>
    <filter id="slice-shadow" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="8" />
    </filter>
    <mask id="slice-flesh-mask">
      <path d={toPath(OUTLINE)} fill="white" />
      {HOLE_PATHS.map((d) => (
        <path key={d} d={d} fill="black" />
      ))}
    </mask>
    <mask id="slice-wall-mask">
      <rect width={VIEW} height={VIEW} fill="white" />
      {FLOOR_PATHS.map((d) => (
        <path key={d} d={d} fill="black" />
      ))}
    </mask>
    <clipPath id="slice-hole-clip">
      {HOLE_PATHS.map((d) => (
        <path key={d} d={d} />
      ))}
    </clipPath>
  </defs>
);

/** Starchy flesh: shaded body, fibrous grain, a darker cortex. */
const Flesh = () => (
  <g mask="url(#slice-flesh-mask)">
    <path d={toPath(OUTLINE)} fill="url(#slice-flesh)" />
    <rect
      width={VIEW}
      height={VIEW}
      filter="url(#slice-grain)"
      opacity={0.2}
      style={{ mixBlendMode: "multiply" }}
    />
    <path
      d={toPath(OUTLINE)}
      fill="none"
      stroke={FLESH.edge}
      strokeWidth={14}
      strokeOpacity={0.55}
      filter="url(#slice-soft)"
    />
  </g>
);

/**
 * Each canal shows its far wall where the top opening and the receding floor
 * disagree; the floor itself is a window onto the water below.
 */
const Canals = () => (
  <g clipPath="url(#slice-hole-clip)">
    <g mask="url(#slice-wall-mask)">
      {HOLE_PATHS.map((d) => (
        <path key={d} d={d} fill={FLESH.wall} />
      ))}
    </g>
    {FLOOR_PATHS.map((d) => (
      <path key={d} d={d} fill={FLESH.well} fillOpacity={0.3} />
    ))}
    <g fill="none" stroke={FLESH.shade} filter="url(#slice-soft)">
      {FLOOR_PATHS.map((d) => (
        <path key={d} d={d} strokeWidth={5} strokeOpacity={0.6} />
      ))}
    </g>
  </g>
);

const CanalLips = () => (
  <g fill="none" stroke={FLESH.skin} strokeWidth={0.9} strokeOpacity={0.55}>
    {HOLE_PATHS.map((d) => (
      <path key={d} d={d} />
    ))}
  </g>
);

const Pores = () => (
  <g fill={FLESH.pore}>
    {PORES.map((pore) => (
      <circle
        key={`${pore.x}-${pore.y}`}
        cx={pore.x}
        cy={pore.y}
        r={pore.r}
        fillOpacity={0.75}
      />
    ))}
  </g>
);

/**
 * Where slice meets water seen from above: a faint shadow on the pond floor
 * just past the lit side, then the meniscus — a dark seam where the surface
 * bends down to the slice, with a thin glint just outside it.
 */
const Waterline = () => (
  <g fill="none">
    <path
      d={toPath(OUTLINE)}
      transform="translate(5 7)"
      fill="black"
      fillOpacity={0.22}
      filter="url(#slice-shadow)"
    />
    <path
      d={toPath(OUTLINE)}
      stroke="white"
      strokeOpacity={0.22}
      strokeWidth={7}
      filter="url(#slice-soft)"
    />
    <path
      d={toPath(OUTLINE)}
      stroke="black"
      strokeOpacity={0.35}
      strokeWidth={3}
      filter="url(#slice-soft)"
    />
  </g>
);

type Vec = readonly [number, number];

export type SurfacePose = {
  /** Toward the side that dips, radians. */
  readonly tilt: Vec;
  readonly maxTilt: number;
  /** 1 pressed down, -1 riding high. */
  readonly bob: number;
};

type Stop = readonly [offset: number, opacity: number];

const setStops = (gradient: Element | null, stops: readonly Stop[]) => {
  gradient?.querySelectorAll("stop").forEach((stop, i) => {
    const [offset, opacity] = stops[i] ?? [1, 0];
    stop.setAttribute("offset", offset.toFixed(3));
    stop.setAttribute("stop-opacity", opacity.toFixed(3));
  });
};

const setAttributes = (el: Element | null, values: Record<string, number>) => {
  for (const [name, value] of Object.entries(values)) {
    el?.setAttribute(name, value.toFixed(3));
  }
};

/** Dry flesh, a glint where the water's edge catches the light, then water. */
const VEIL_STOPS = [
  { name: "dry", color: "var(--background)" },
  { name: "edge", color: "var(--background)" },
  { name: "glint", color: "white" },
  { name: "wet", color: "var(--background)" },
  { name: "deep", color: "var(--background)" },
] as const;
const SOAK_STOPS = 2;

/**
 * The live surface over the slice, repainted every frame while the slice
 * itself stays a still layer: water washing over the side that dips, a wet
 * rim that deepens as it presses down, and a sheen that slides as it rocks.
 */
export const SliceSurface = () => (
  <g>
    <defs>
      <mask id="slice-surface-mask">
        <path d={toPath(OUTLINE)} fill="white" />
        {HOLE_PATHS.map((d) => (
          <path key={d} d={d} fill="black" />
        ))}
      </mask>
      <linearGradient id="slice-veil">
        {VEIL_STOPS.map((stop) => (
          <stop key={stop.name} stopColor={stop.color} stopOpacity={0} />
        ))}
      </linearGradient>
      <radialGradient id="slice-soak">
        {range(SOAK_STOPS).map((i) => (
          <stop key={i} stopColor="var(--background)" stopOpacity={0} />
        ))}
      </radialGradient>
      <radialGradient id="slice-sheen" cx={0.36} cy={0.28} r={0.48}>
        <stop offset="0%" stopColor="white" stopOpacity={0.55} />
        <stop offset="100%" stopColor="white" stopOpacity={0} />
      </radialGradient>
    </defs>
    <g mask="url(#slice-surface-mask)">
      <path d={toPath(OUTLINE)} fill="url(#slice-sheen)" />
      <path d={toPath(OUTLINE)} fill="url(#slice-soak)" />
      <path d={toPath(OUTLINE)} fill="url(#slice-veil)" />
    </g>
  </g>
);

/** Moves the surface to a pose without a React render. */
export const applySurface = (svg: SVGSVGElement, pose: SurfacePose) => {
  const lean = Math.hypot(pose.tilt[0], pose.tilt[1]);
  const dip = Math.min(lean / pose.maxTilt, 1);
  const down = Math.max(pose.bob, 0);
  // Screen y runs down; the pose's y runs up.
  const [ux, uy] =
    lean > 1e-6 ? [pose.tilt[0] / lean, -pose.tilt[1] / lean] : [1, 0];
  const waterline = 1 - (0.03 + 0.17 * dip + 0.03 * down);
  const wash = 0.3 + 0.7 * dip;

  const veil = svg.querySelector("#slice-veil");
  setAttributes(veil, {
    x1: 0.5 - 0.5 * ux,
    y1: 0.5 - 0.5 * uy,
    x2: 0.5 + 0.5 * ux,
    y2: 0.5 + 0.5 * uy,
  });
  setStops(veil, [
    [0, 0],
    [waterline - 0.06, 0],
    [waterline - 0.012, 0.1 * wash],
    [waterline + 0.03, 0.22 * wash],
    [1, 0.5 * wash],
  ]);
  setStops(svg.querySelector("#slice-soak"), [
    [1 - (0.04 + 0.05 * down), 0],
    [1, 0.18 + 0.22 * down],
  ]);
  setAttributes(svg.querySelector("#slice-sheen"), {
    cx: 0.36 - pose.tilt[0] * 1.6,
    cy: 0.28 + pose.tilt[1] * 1.6,
  });
};

export const RenkonSlice = () => (
  <g className="pond-slice">
    <SliceDefs />
    <Waterline />
    <Flesh />
    <path
      d={toPath(OUTLINE)}
      fill="none"
      stroke={FLESH.skin}
      strokeWidth={2.2}
      strokeOpacity={0.85}
    />
    <Canals />
    <CanalLips />
    <Pores />
  </g>
);
