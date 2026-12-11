/**
 * How the slice rides the pond: it rests on still water, rocks on
 * a damped spring when a stroke or the koi disturbs the water near it, and
 * drifts a little before settling back. Held, it sinks under the finger, dips
 * toward it and follows it a short way; let go, it bobs back up. A stroke
 * that tips it sends a ring out from the side that dips. Pure, stepped from
 * the plate's clock.
 *
 * Plate units throughout (heights, y up). Tilt points toward the side that
 * dips, its length the angle in radians.
 */
import type { KoiWake } from "./koi";

type Vec = readonly [number, number];

export type FloatState = {
  readonly time: number;
  readonly tilt: Vec;
  readonly spin: Vec;
  readonly drift: Vec;
  readonly glide: Vec;
  /** How far it is pressed into the water, 0 at rest. */
  readonly sink: number;
  readonly sinkSpeed: number;
};

/** A press on the slice (depth > 0) or a let-go (depth < 0), plate units. */
export type Poke = {
  readonly at: Vec;
  readonly depth: number;
};

/** A pointer stroke across the water, plate units and plate heights a second. */
export type Nudge = {
  readonly at: Vec;
  readonly velocity: Vec;
};

export type FloatInput = {
  readonly time: number;
  readonly sun: Vec;
  /** Slice radius, plate heights. */
  readonly radius: number;
  readonly koi: readonly KoiWake[];
  readonly nudges: readonly Nudge[];
  /** Where a finger holds the slice, plate units; null when nobody does. */
  readonly grip: Vec | null;
  readonly pokes: readonly Poke[];
};

/** A ring to send from the side of the rim that dips, strength 0 to 1. */
export type Dip = {
  readonly toward: Vec;
  readonly strength: number;
};

/** Stroke spin gathering toward the next dip ripple. */
export type DipGather = {
  readonly impulse: Vec;
  readonly time: number;
  readonly last: number;
};

export type FloatPose = {
  readonly tilt: Vec;
  readonly drift: Vec;
  /** 0 at rest; positive pressed under, negative riding high as it bobs back up. */
  readonly bob: number;
};

export const MAX_TILT = 0.14;
const MAX_DRIFT = 0.014;
const TILT_K = 14; // spring stiffness: a rock takes about 1.7s
const TILT_C = 3.4; // about half critical: one or two sways, then still
const DRIFT_K = 2.5;
const DRIFT_C = 2.2;
const SINK_K = 38; // a quick bob: about a second a cycle
const SINK_C = 3.2; // under-damped, so a let-go bounces twice
const GRIP_SINK = 0.7;
const GRIP_TILT = MAX_TILT * 0.8;
const GRIP_FOLLOW = 0.3; // share of the finger's offset the slice follows
const MAX_GRIP_DRIFT = 0.045;
const POKE_SPIN = 0.5;
const POKE_SINK = 2.6;
const SUBSTEP = 1 / 60;
const DIP_MIN = 0.3; // gathered spin that makes a ripple
const DIP_GAP = 0.45; // seconds between dip ripples
const DIP_FADE = 4; // how fast gathered spin leaks away, per second
const DIP_BASE = 0.5; // a ripple just at the threshold
const DIP_GAIN = 1;
const DIP_MAX = 0.75; // a dip ripple stays softer than a press

export const FLOAT_REST: FloatState = {
  time: Number.NaN,
  tilt: [0, 0],
  spin: [0, 0],
  drift: [0, 0],
  glide: [0, 0],
  sink: 0,
  sinkSpeed: 0,
};

export const DIP_REST: DipGather = {
  impulse: [0, 0],
  time: 0,
  last: Number.NEGATIVE_INFINITY,
};

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]];
const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k];
const length = (a: Vec): number => Math.hypot(a[0], a[1]);
const unit = (a: Vec): Vec => scale(a, 1 / Math.max(length(a), 1e-6));
const clampLength = (a: Vec, max: number): Vec =>
  length(a) > max ? scale(unit(a), max) : a;

/** A slow sway so the slice is never quite still. */
const sway = (t: number): Vec => [
  0.012 * Math.sin(t * 0.71),
  0.012 * Math.cos(t * 0.53 + 1),
];

/** A koi near the slice tips it toward itself and drags it along. */
const pullOf = (koi: KoiWake, input: FloatInput): Vec => {
  const offset = sub(koi.head, input.sun);
  const reach = length(offset) / (input.radius * 1.4);
  const near = Math.exp(-reach * reach) * (1 - koi.depth);
  return add(scale(unit(offset), 0.06 * near), scale(koi.velocity, near));
};

/** Every koi's pull, summed. */
const koiPull = (input: FloatInput): Vec =>
  input.koi.reduce<Vec>((sum, koi) => add(sum, pullOf(koi, input)), [0, 0]);

/** How much a stroke this far from the slice's edge reaches it. */
const reachOf = (nudge: Nudge, input: FloatInput): number => {
  const gap = Math.max(length(sub(input.sun, nudge.at)) - input.radius, 0);
  return Math.exp(-((gap / 0.12) ** 2));
};

/**
 * A stroke's wave lifts the near side first, so the slice dips away from the
 * pointer, and the push carries it along the stroke.
 */
const spinOf = (nudge: Nudge, input: FloatInput): Vec => {
  const reach = reachOf(nudge, input);
  const away = unit(sub(input.sun, nudge.at));
  return add(
    scale(away, length(nudge.velocity) * 0.09 * reach),
    scale(nudge.velocity, 0.06 * reach),
  );
};

/** The spin this frame's strokes give the slice, toward the side they dip. */
const strokeSpin = (input: FloatInput): Vec =>
  total(input.nudges.map((n) => spinOf(n, input)));

const glideOf = (nudge: Nudge, input: FloatInput): Vec =>
  scale(nudge.velocity, 0.03 * reachOf(nudge, input));

const total = (vectors: readonly Vec[]): Vec =>
  vectors.reduce<Vec>(add, [0, 0]);

/** A press dips the side it lands on; how far off centre sets how hard. */
const pokeSpin = (poke: Poke, input: FloatInput): Vec => {
  const offset = sub(poke.at, input.sun);
  const lever = Math.min(length(offset) / input.radius, 1);
  return scale(unit(offset), POKE_SPIN * lever * poke.depth);
};

const kick = (state: FloatState, input: FloatInput): FloatState => ({
  ...state,
  spin: clampLength(
    add(
      state.spin,
      total([
        strokeSpin(input),
        ...input.pokes.map((poke) => pokeSpin(poke, input)),
      ]),
    ),
    0.8,
  ),
  sinkSpeed:
    state.sinkSpeed +
    input.pokes.reduce((sum, poke) => sum + poke.depth * POKE_SINK, 0),
  glide: clampLength(
    add(state.glide, total(input.nudges.map((n) => glideOf(n, input)))),
    0.05,
  ),
});

const spring = (
  position: Vec,
  velocity: Vec,
  target: Vec,
  k: number,
  c: number,
  dt: number,
): readonly [Vec, Vec] => {
  const force = sub(scale(sub(target, position), k), scale(velocity, c));
  const next = add(velocity, scale(force, dt));
  return [add(position, scale(next, dt)), next];
};

/** Held: dipped toward the finger and drawn a little after it. */
const gripTilt = (input: FloatInput): Vec =>
  input.grip
    ? clampLength(
        scale(sub(input.grip, input.sun), GRIP_TILT / input.radius),
        GRIP_TILT,
      )
    : [0, 0];

const gripDrift = (input: FloatInput): Vec =>
  input.grip
    ? clampLength(
        scale(sub(input.grip, input.sun), GRIP_FOLLOW),
        MAX_GRIP_DRIFT,
      )
    : [0, 0];

/** A held slice may wander further; let go, it may not wander any further out. */
const driftLimit = (state: FloatState, input: FloatInput): number =>
  input.grip ? MAX_GRIP_DRIFT : Math.max(MAX_DRIFT, length(state.drift));

const sinkStep = (
  state: FloatState,
  input: FloatInput,
  dt: number,
): readonly [number, number] => {
  const target = input.grip ? GRIP_SINK : 0;
  const force = (target - state.sink) * SINK_K - state.sinkSpeed * SINK_C;
  const speed = state.sinkSpeed + force * dt;
  return [state.sink + speed * dt, speed];
};

const settle = (
  state: FloatState,
  input: FloatInput,
  dt: number,
): FloatState => {
  const target = add(add(sway(input.time), koiPull(input)), gripTilt(input));
  const [tilt, spin] = spring(
    state.tilt,
    state.spin,
    target,
    TILT_K,
    TILT_C,
    dt,
  );
  const [drift, glide] = spring(
    state.drift,
    state.glide,
    gripDrift(input),
    DRIFT_K,
    DRIFT_C,
    dt,
  );
  const [sink, sinkSpeed] = sinkStep(state, input, dt);
  return {
    time: state.time,
    tilt: clampLength(tilt, MAX_TILT),
    spin,
    drift: clampLength(drift, driftLimit(state, input)),
    glide,
    sink,
    sinkSpeed,
  };
};

export const stepFloat = (state: FloatState, input: FloatInput): FloatState => {
  const elapsed = Number.isNaN(state.time)
    ? 0
    : Math.min(Math.max(input.time - state.time, 0), 0.1);
  const steps = Math.ceil(elapsed / SUBSTEP);
  const kicked = kick(state, input);
  const settled = Array.from({ length: steps }).reduce<FloatState>(
    (s) => settle(s, input, elapsed / steps),
    kicked,
  );
  return { ...settled, time: input.time };
};

/**
 * Gathers the spin strokes give the slice; once it is enough to tip it, a
 * ring leaves from the side that dips. A held slice sends its own rings.
 */
export const gatherDip = (
  gather: DipGather,
  input: FloatInput,
): readonly [DipGather, Dip | null] => {
  const fade = Math.exp(-Math.max(input.time - gather.time, 0) * DIP_FADE);
  const impulse: Vec = input.grip
    ? [0, 0]
    : add(scale(gather.impulse, fade), strokeSpin(input));
  const strength = length(impulse);
  if (strength < DIP_MIN || input.time - gather.last < DIP_GAP) {
    return [{ impulse, time: input.time, last: gather.last }, null];
  }
  return [
    { impulse: [0, 0], time: input.time, last: input.time },
    {
      toward: unit(impulse),
      strength: Math.min(DIP_BASE + (strength - DIP_MIN) * DIP_GAIN, DIP_MAX),
    },
  ];
};

export const floatPose = (state: FloatState): FloatPose => ({
  tilt: state.tilt,
  drift: state.drift,
  bob: state.sink * 1.4,
});
