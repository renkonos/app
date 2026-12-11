/**
 * Hero visual: a renkon slice floating on a still pond, seen from above.
 * The water stays flat until the slice is touched (WebGL2): press it and it
 * sinks and knocks a ring loose, settling any rings still out; drag it and it
 * pushes rings ahead of it; let go and it bobs up with one more. A passing
 * pointer drags a wake, and a stroke that tips the slice sends an arc of ring
 * out from the side that dips. Without WebGL2 it floats on the bare page.
 */
import {
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useRef,
} from "react";
import {
  DIP_REST,
  type Dip,
  type DipGather,
  FLOAT_REST,
  type FloatInput,
  type FloatPose,
  type FloatState,
  floatPose,
  gatherDip,
  MAX_TILT,
  type Nudge,
  type Poke,
  stepFloat,
} from "../lib/marbling/float";
import { koiWakes } from "../lib/marbling/koi";
import type { MarblingSettings } from "../lib/marbling/renderer";
import { useMarbling } from "../lib/marbling/use-marbling";
import {
  applySurface,
  RenkonSlice,
  SLICE_R,
  SliceSurface,
} from "./renkon-slice";

const VIEW = 600;
const C = VIEW / 2;
const DEG = 180 / Math.PI;

/** The pond is square, so plate units are plain uv. */
const SUN = [0.5, 0.5] as const;
const SUN_RADIUS = (SLICE_R * 1.04) / VIEW;

type Vec2 = readonly [number, number];

type PointerSample = {
  readonly at: Vec2;
  readonly when: number;
};

/** Ring strengths, 0 to 1: a press lands hardest, a drag step lightest. */
const PULSE = { press: 0.9, drag: 0.4, letGo: 0.5 } as const;
/** How far a held pointer travels, plate units, between pushed rings. */
const DRAG_STEP = 0.035;
/** The slice's footprint, as a share of the pond. */
const SLICE_BOX = {
  inset: `${((C - SLICE_R) / VIEW) * 100}%`,
  size: `${((2 * SLICE_R) / VIEW) * 100}%`,
};

/** The slice is the sun: rings leave from under its edge. */
const POND_PLATE: Partial<MarblingSettings> = {
  /** A still pond seen from above, lit from the top left. */
  print: "water",
  sun: SUN,
  sunRadius: SUN_RADIUS,
  showSun: false,
  grid: 180,
  warm: 60,
  koi: true,
  idle: 0.008,
  line: 1,
  /** A stick through pond ripples: thin tip, firm drag, a wake that settles. */
  splatRadius: 0.01,
  splatGain: 0.4,
  damping: 1.6,
};

/** Rocked and pressed into the water: the dipping side recedes. */
const raftTransform = ({ tilt, drift, bob }: FloatPose, size: number) =>
  [
    `translate3d(${drift[0] * size}px, ${-drift[1] * size}px, 0)`,
    `perspective(${size * 2}px)`,
    `rotateX(${tilt[1] * DEG}deg)`,
    `rotateY(${tilt[0] * DEG}deg)`,
    `scale(${1 - 0.012 * bob})`,
  ].join(" ");

/** Hanko — the one vermilion mark on the page. */
const Seal = () => (
  <span
    aria-hidden="true"
    className="pond-seal absolute right-[14%] bottom-[16%] grid size-11 place-items-center rounded-[3px] bg-maple-seal font-display text-[13px] leading-none text-background [writing-mode:vertical-rl]"
  >
    記憶
  </span>
);

type RaftProps = {
  readonly raftRef: RefObject<HTMLDivElement | null>;
  readonly surfaceRef: RefObject<SVGSVGElement | null>;
  /** Rides with the slice, so a hit target over it follows its drift. */
  readonly children?: ReactNode;
};

/**
 * The slice as a still layer and its live surface above it, moved together
 * by one transform so only the surface repaints.
 */
const Raft = ({ raftRef, surfaceRef, children }: RaftProps) => (
  <div
    ref={raftRef}
    className="pointer-events-none absolute inset-0 will-change-transform"
  >
    <svg
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      className="absolute inset-0 size-full"
      aria-hidden="true"
    >
      <RenkonSlice />
    </svg>
    <svg
      ref={surfaceRef}
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      className="absolute inset-0 size-full"
      aria-hidden="true"
    >
      <SliceSurface />
    </svg>
    {children}
  </div>
);

/** A client position as plate uv over the pond (y up). */
const toPlate = (el: HTMLElement, clientX: number, clientY: number): Vec2 => {
  const rect = el.getBoundingClientRect();
  return [
    (clientX - rect.left) / rect.width,
    1 - (clientY - rect.top) / rect.height,
  ];
};

const pointerSample = (event: PointerEvent<HTMLElement>): PointerSample => ({
  at: toPlate(event.currentTarget, event.clientX, event.clientY),
  when: event.timeStamp / 1000,
});

const lerp = (a: Vec2, b: Vec2, k: number): Vec2 => [
  a[0] + (b[0] - a[0]) * k,
  a[1] + (b[1] - a[1]) * k,
];

const unitBetween = (from: Vec2, to: Vec2): Vec2 => {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.max(Math.hypot(dx, dy), 1e-6);
  return [dx / len, dy / len];
};

/** A stroke between two pointer samples, or none if they are too far apart. */
const nudgeBetween = (
  last: PointerSample | null,
  next: PointerSample,
): Nudge | null => {
  const dt = last ? next.when - last.when : 0;
  if (!last || dt <= 0 || dt > 0.1) return null;
  return {
    at: next.at,
    velocity: [(next.at[0] - last.at[0]) / dt, (next.at[1] - last.at[1]) / dt],
  };
};

/** Steps the slice's float each plate frame and poses the raft to match. */
const useFloat = () => {
  const raftRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<SVGSVGElement>(null);
  const floatRef = useRef<FloatState>(FLOAT_REST);
  const nudgesRef = useRef<readonly Nudge[]>([]);
  const pokesRef = useRef<readonly Poke[]>([]);
  const gripRef = useRef<Vec2 | null>(null);
  const lastRef = useRef<PointerSample | null>(null);
  const dipRef = useRef<DipGather>(DIP_REST);

  const frameInput = (time: number): FloatInput => {
    const input = {
      time,
      sun: SUN,
      radius: SUN_RADIUS,
      koi: koiWakes(time, SUN),
      nudges: nudgesRef.current,
      grip: gripRef.current,
      pokes: pokesRef.current,
    };
    nudgesRef.current = [];
    pokesRef.current = [];
    return input;
  };

  /** Steps and poses the slice; returns a ring to send if a stroke tipped it. */
  const ride = (time: number): Dip | null => {
    const input = frameInput(time);
    floatRef.current = stepFloat(floatRef.current, input);
    const [gather, dip] = gatherDip(dipRef.current, input);
    dipRef.current = gather;
    const pose = floatPose(floatRef.current);
    const raft = raftRef.current;
    const surface = surfaceRef.current;
    if (raft) raft.style.transform = raftTransform(pose, raft.clientWidth);
    if (surface) applySurface(surface, { ...pose, maxTilt: MAX_TILT });
    return dip;
  };

  const track = (event: PointerEvent<HTMLElement>) => {
    const next = pointerSample(event);
    const nudge = nudgeBetween(lastRef.current, next);
    lastRef.current = next;
    if (nudge) nudgesRef.current = [...nudgesRef.current, nudge];
  };

  const untrack = () => {
    lastRef.current = null;
  };

  const poke = (next: Poke) => {
    pokesRef.current = [...pokesRef.current, next];
  };

  const hold = (at: Vec2 | null) => {
    gripRef.current = at;
  };

  /** Where the slice floats now, plate uv. */
  const centre = (): Vec2 => {
    const [dx, dy] = floatRef.current.drift;
    return [SUN[0] + dx, SUN[1] + dy];
  };

  return { raftRef, surfaceRef, ride, track, untrack, poke, hold, centre };
};

type Float = ReturnType<typeof useFloat>;
type Plate = ReturnType<typeof useMarbling>;

type SliceTouchOptions = {
  readonly pondRef: RefObject<HTMLDivElement | null>;
  readonly float: Float;
  readonly plate: Plate;
};

/**
 * Press, drag and let go of the slice. Each knocks a ring loose from where
 * the slice floats: a press off-centre toward the finger, a drag ahead of the
 * motion, a let-go from the middle. A press settles the rings still out, so
 * each touch starts the water afresh.
 */
const useSliceTouch = ({ pondRef, float, plate }: SliceTouchOptions) => {
  const lastPulseRef = useRef<Vec2 | null>(null);

  const at = (event: PointerEvent<HTMLElement>): Vec2 | null => {
    const pond = pondRef.current;
    return pond ? toPlate(pond, event.clientX, event.clientY) : null;
  };

  const press = (spot: Vec2) => {
    const knock = lerp(float.centre(), spot, 0.25);
    plate.clear();
    plate.pulse(knock[0], knock[1], PULSE.press);
    float.poke({ at: spot, depth: 1 });
  };

  const letGo = (spot: Vec2) => {
    const [x, y] = float.centre();
    plate.pulse(x, y, PULSE.letGo);
    float.poke({ at: spot, depth: -0.5 });
  };

  const down = (event: PointerEvent<HTMLButtonElement>) => {
    const spot = at(event);
    if (!spot) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    lastPulseRef.current = spot;
    float.hold(spot);
    press(spot);
  };

  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const spot = at(event);
    const last = lastPulseRef.current;
    if (!spot || !last) return;
    float.hold(spot);
    if (Math.hypot(spot[0] - last[0], spot[1] - last[1]) < DRAG_STEP) return;
    const [cx, cy] = float.centre();
    const [dx, dy] = unitBetween(last, spot);
    plate.pulse(cx + dx * 0.015, cy + dy * 0.015, PULSE.drag);
    lastPulseRef.current = spot;
  };

  const up = (event: PointerEvent<HTMLButtonElement>) => {
    const spot = lastPulseRef.current;
    if (!spot) return;
    lastPulseRef.current = null;
    float.hold(null);
    letGo(at(event) ?? spot);
  };

  /** Enter or Space: a press and a let-go, a beat apart. */
  const tap = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail !== 0) return;
    const spot = float.centre();
    press(spot);
    window.setTimeout(() => letGo(spot), 240);
  };

  return { down, move, up, tap };
};

export const RenkonPond = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pondRef = useRef<HTMLDivElement>(null);
  const float = useFloat();
  const ride = (time: number) => {
    const dip = float.ride(time);
    if (!dip) return;
    const [x, y] = float.centre();
    plate.pulse(x, y, dip.strength, dip.toward);
  };
  const plate = useMarbling({
    canvasRef,
    settings: POND_PLATE,
    onFrame: ride,
  });
  const touch = useSliceTouch({ pondRef, float, plate });

  const stir = (event: PointerEvent<HTMLDivElement>) => {
    plate.stir(event.clientX, event.clientY);
    float.track(event);
  };

  const release = () => {
    plate.release();
    float.untrack();
  };

  return (
    <div
      ref={pondRef}
      className="group/pond relative mx-auto aspect-square w-full max-w-[560px]"
      data-marbled={plate.ready}
      onPointerMove={stir}
      onPointerLeave={release}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="A lotus-root cross-section floating on a still pond"
        className="pond-plate absolute inset-0 size-full opacity-0 transition-opacity duration-1000 group-data-[marbled=true]/pond:opacity-100"
      />
      <Raft raftRef={float.raftRef} surfaceRef={float.surfaceRef}>
        <button
          type="button"
          aria-label="Press the lotus root to send a ripple across the pond"
          className="pointer-events-auto absolute cursor-grab touch-pan-y rounded-full outline-offset-4 outline-ring focus-visible:outline-2 active:cursor-grabbing"
          style={{
            left: SLICE_BOX.inset,
            top: SLICE_BOX.inset,
            width: SLICE_BOX.size,
            height: SLICE_BOX.size,
          }}
          onPointerDown={touch.down}
          onPointerMove={touch.move}
          onPointerUp={touch.up}
          onPointerCancel={touch.up}
          onClick={touch.tap}
        />
      </Raft>
      <Seal />
    </div>
  );
};
