/**
 * Koi under the pond, posed from the clock alone so warm-up, reduced motion
 * and live frames all agree. Each head follows its own slow, never quite
 * repeating loop around the sun; the body trails it by arc length, so it
 * bends through turns, and a wave runs down to the tail.
 *
 * They swim in bursts: a few hard beats of the tail, then a long glide with
 * the tail nearly still and the pectorals spread to brake. The clock each
 * fish swims by is warped to match, so the beat quickens as it speeds up and
 * the body keeps to the same line through the water.
 *
 * Everything is in plate units (heights, x stretched by aspect), relative to
 * the sun, matching the shaders.
 */

export const KOI_JOINTS = 12;
const TAU = Math.PI * 2;
const WALK_STEP = 0.04; // seconds per step when tracing the trail back
/** Phase lag of the body wave per joint: about one wave down the body. */
const WAVE_LAG = 0.55;

type Vec = readonly [number, number];

/** Tancho: white with one red crown. Kohaku: white with red saddles. */
export type KoiKind = "tancho" | "kohaku";

type DepthCycle = {
  readonly mid: number;
  readonly swing: number;
  /** Radians a second; a couple of minutes a cycle. */
  readonly rate: number;
  readonly phase: number;
};

export type KoiSpec = {
  readonly kind: KoiKind;
  /** Snout to tail root, plate heights. */
  readonly length: number;
  /** The head's loop around the sun, by path angle. */
  readonly path: (u: number) => Vec;
  /** Path radians a second, on average. */
  readonly cruise: number;
  /** Where on the loop the first frame finds it. */
  readonly start: number;
  /** Share of cruise speed gained in a burst and lost in a glide. */
  readonly surge: number;
  /** Radians a second of the burst-and-glide cycle. */
  readonly surgeRate: number;
  readonly surgePhase: number;
  /** Tail beats a second at cruise speed. */
  readonly beat: number;
  /** Plate heights at the tail root, at full effort. */
  readonly swing: number;
  readonly depth: DepthCycle;
};

/** The tancho: a figure eight through the middle, under the slice. */
const TANCHO: KoiSpec = {
  kind: "tancho",
  length: 0.17,
  path: (u) => [
    0.29 * Math.sin(u) + 0.05 * Math.sin(2.7 * u + 1.1),
    0.24 * Math.sin(2 * u + 0.6) + 0.04 * Math.cos(1.9 * u + 0.3),
  ],
  cruise: 0.13,
  start: 5.2, // gliding in past the slice
  surge: 0.4,
  surgeRate: 0.85,
  surgePhase: 0,
  beat: 1.05,
  swing: 0.013,
  depth: { mid: 0.42, swing: 0.3, rate: 0.05, phase: 0 },
};

/** The kohaku: smaller, circling the rim the other way, a touch deeper. */
const KOHAKU: KoiSpec = {
  kind: "kohaku",
  length: 0.145,
  path: (u) => [
    0.3 * Math.cos(u) + 0.06 * Math.cos(3 * u + 0.8),
    -0.29 * Math.sin(u) + 0.05 * Math.sin(2.2 * u + 2.1),
  ],
  cruise: 0.21,
  start: 6.1, // coming round the far side as the tancho arrives
  surge: 0.5,
  surgeRate: 0.62,
  surgePhase: 2.1,
  beat: 1.3,
  swing: 0.011,
  depth: { mid: 0.5, swing: 0.28, rate: 0.037, phase: 1.3 },
};

/** Drawn deepest first is the shader's job; this is just who swims. */
export const KOIS: readonly KoiSpec[] = [TANCHO, KOHAKU];

export type KoiPose = {
  /** Joints, head first, flattened x,y pairs in plate units. */
  readonly spine: Float32Array;
  readonly head: Vec;
  /** Head velocity, plate heights a second. */
  readonly velocity: Vec;
  /** 0 just under the surface, 1 as deep as it goes. */
  readonly depth: number;
  /** 0 tucked for a burst, 1 spread wide to brake in a glide. */
  readonly flare: number;
  /** Unit direction the tail fan points, lagging the tail's sweep. */
  readonly fin: Vec;
  readonly kind: KoiKind;
  /** Body length over the reference koi's, for girth and fins. */
  readonly size: number;
};

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]];
const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k];
const length = (a: Vec): number => Math.hypot(a[0], a[1]);
const normalize = (a: Vec): Vec => scale(a, 1 / Math.max(length(a), 1e-6));
const perpendicular = (a: Vec): Vec => [-a[1], a[0]];
const smoothstep = (lo: number, hi: number, x: number): number => {
  const k = Math.min(Math.max((x - lo) / (hi - lo), 0), 1);
  return k * k * (3 - 2 * k);
};

/** Where the burst-and-glide cycle is, radians. */
const surgeAngle = (spec: KoiSpec, t: number): number =>
  spec.surgeRate * t + spec.surgePhase;

/**
 * The fish's own clock: runs fast in a burst, slow in a glide, and averages
 * out to real time. Its rate is 1 + surge·cos(surgeAngle).
 */
const swimClock = (spec: KoiSpec, t: number): number =>
  t +
  (spec.surge / spec.surgeRate) *
    (Math.sin(surgeAngle(spec, t)) - Math.sin(spec.surgePhase));

/** Speed as a share of cruise. */
const pace = (spec: KoiSpec, t: number): number =>
  1 + spec.surge * Math.cos(surgeAngle(spec, t));

/** How hard the tail works: most while speeding up, least while coasting. */
const effort = (spec: KoiSpec, t: number): number =>
  smoothstep(-0.35, 0.75, -Math.sin(surgeAngle(spec, t) - 0.5));

/** The head's path around the sun, before the body follows it. */
const swim = (spec: KoiSpec, t: number): Vec =>
  spec.path(spec.start + spec.cruise * swimClock(spec, t));

/** Rises and sinks over a couple of minutes; never quite lost. */
const depthAt = ({ depth }: KoiSpec, t: number): number =>
  depth.mid - depth.swing * Math.cos(t * depth.rate + depth.phase);

/** Walks the trail back from the head, dropping a joint every segment. */
const trail = (spec: KoiSpec, t: number): Vec[] => {
  const segment = spec.length / (KOI_JOINTS - 1);
  const joints: Vec[] = [swim(spec, t)];
  let previous = joints[0];
  let walked = 0;
  let back = t;
  while (joints.length < KOI_JOINTS) {
    back -= WALK_STEP;
    const next = swim(spec, back);
    const step = length(sub(next, previous));
    if (walked + step >= segment) {
      const k = (segment - walked) / Math.max(step, 1e-6);
      const joint = add(previous, scale(sub(next, previous), k));
      joints.push(joint);
      previous = joint;
      walked = 0;
      back += WALK_STEP * (1 - k);
    } else {
      walked += step;
      previous = next;
    }
  }
  return joints;
};

/**
 * How far each joint swings, as a share of the tail's: a little yaw at the
 * head, stillest just behind it, then growing to the tail (carangiform).
 */
const envelope = (s: number): number => 0.12 - 0.3 * s + 1.18 * s * s;

/** Tail-beat phase: tied to the fish's clock, so it quickens with speed. */
const beatPhase = (spec: KoiSpec, t: number): number =>
  TAU * spec.beat * swimClock(spec, t);

const sideAt = (joints: readonly Vec[], i: number): Vec => {
  const ahead = joints[Math.max(i - 1, 0)];
  const behind = joints[Math.min(i + 1, KOI_JOINTS - 1)];
  return perpendicular(normalize(sub(ahead, behind)));
};

type Undulation = {
  readonly joints: Vec[];
  readonly fin: Vec;
};

/** The side-to-side wave travelling tailward, and the fan trailing it. */
const undulate = (
  spec: KoiSpec,
  joints: readonly Vec[],
  t: number,
): Undulation => {
  const phase = beatPhase(spec, t);
  const amplitude = spec.swing * (0.3 + 0.7 * effort(spec, t));
  const swung = joints.map((joint, i) => {
    const s = i / (KOI_JOINTS - 1);
    const swing = amplitude * envelope(s) * Math.sin(phase - i * WAVE_LAG);
    return add(joint, scale(sideAt(joints, i), swing));
  });
  // The fan is soft: it trails the root's sweep, pointing away from the side
  // the root is moving toward.
  const last = KOI_JOINTS - 1;
  const root = sub(swung[last], swung[last - 1]);
  const sweep = Math.cos(phase - last * WAVE_LAG) * (amplitude / spec.swing);
  const fin = normalize(
    sub(normalize(root), scale(sideAt(joints, last), 0.55 * sweep)),
  );
  return { joints: swung, fin };
};

const velocityAt = (spec: KoiSpec, time: number): Vec =>
  scale(sub(swim(spec, time + 0.05), swim(spec, time - 0.05)), 10);

/** Pectorals spread as it slows, tuck in as it bursts. */
const flareAt = (spec: KoiSpec, t: number): number =>
  1 - smoothstep(0.7, 1.35, pace(spec, t));

export type KoiWake = Pick<KoiPose, "head" | "velocity" | "depth">;

/** Just what the wake needs, without tracing the body. */
export const koiWake = (spec: KoiSpec, time: number, sun: Vec): KoiWake => ({
  head: add(swim(spec, time), sun),
  velocity: velocityAt(spec, time),
  depth: depthAt(spec, time),
});

/** Every koi's wake, in KOIS order. */
export const koiWakes = (time: number, sun: Vec): readonly KoiWake[] =>
  KOIS.map((spec) => koiWake(spec, time, sun));

export const koiPose = (spec: KoiSpec, time: number, sun: Vec): KoiPose => {
  const { joints, fin } = undulate(spec, trail(spec, time), time);
  const placed = joints.map((joint) => add(joint, sun));
  return {
    spine: Float32Array.from(placed.flat()),
    head: placed[0],
    velocity: velocityAt(spec, time),
    depth: depthAt(spec, time),
    flare: flareAt(spec, time),
    fin,
    kind: spec.kind,
    size: spec.length / TANCHO.length,
  };
};

/** Every koi's pose, in KOIS order. */
export const koiPoses = (time: number, sun: Vec): readonly KoiPose[] =>
  KOIS.map((spec) => koiPose(spec, time, sun));
