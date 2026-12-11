import tw, { type VariantProps } from "@styled-cva/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

/** Single keyframe animation duration (1400ms) + max stagger delay (820ms). */
const CYCLE_DURATION_MS = 2220;

/** Outer ring — viewBox 0..100. */
const CX = 50;
const CY = 50;
const OUTER_R = 44;
/** Hole radius — dense packing like `renkonos_logo_japandi.jpg`. */
const HOLE_R = 11.4;
/** Distance from center to surrounding hole centers. */
const RING_R = 29.2;

const OUTER_LEN = 2 * Math.PI * OUTER_R;
const HOLE_LEN = 2 * Math.PI * HOLE_R;

/** 24fps frame grid — delays snap to whole frames so stagger stays on cadence. */
const FRAME_MS = 1000 / 24;
const frames = (n: number) => Math.round(n * FRAME_MS);

/** Stagger: outer → center → hex (clockwise from 12 o'clock). */
const DELAY_OUTER = 0;
const DELAY_CENTER = frames(2);
const DELAY_RING_STEP = frames(1);
const DELAY_RING_BASE = frames(4);

/**
 * Loop breath — same order, stretched for ~1.9s cycle with ~40% phase overlap
 * so the ink wave never fully goes quiet.
 */
const LOOP_DELAY_OUTER = 0;
const LOOP_DELAY_CENTER = 140;
const LOOP_DELAY_RING_STEP = 110;
const LOOP_DELAY_RING_BASE = 270;

export type RenkonMotion = "none" | "enter" | "loop";

type Hole = {
  cx: number;
  cy: number;
  r: number;
  enterDelay: number;
  loopDelay: number;
};

const CENTER: Hole = {
  cx: CX,
  cy: CY,
  r: HOLE_R,
  enterDelay: DELAY_CENTER,
  loopDelay: LOOP_DELAY_CENTER,
};

/** Flat-top hex — one hole at 12 o'clock. */
const RING: Hole[] = [0, 1, 2, 3, 4, 5].map((i) => {
  const angle = ((i * 60 - 90) * Math.PI) / 180;
  return {
    cx: CX + RING_R * Math.cos(angle),
    cy: CY + RING_R * Math.sin(angle),
    r: HOLE_R,
    enterDelay: DELAY_RING_BASE + i * DELAY_RING_STEP,
    loopDelay: LOOP_DELAY_RING_BASE + i * LOOP_DELAY_RING_STEP,
  };
});

const ALL_HOLES = [CENTER, ...RING];

/** Map `$animate` prop → internal motion mode. */
export const resolveRenkonMotion = (
  animate: boolean | "loop" | undefined,
): RenkonMotion => {
  if (animate === "loop") return "loop";
  if (animate === false) return "none";
  return "enter";
};

type CircleMotionStyle = React.CSSProperties & {
  "--renkon-len"?: number;
  "--renkon-delay"?: string;
  "--renkon-loop-delay"?: string;
};

type CirclesProps = {
  stroke: string;
  strokeWidth: number;
  opacity?: number;
  motion?: RenkonMotion;
  hoverAnimate?: boolean;
};

const circleClass = (
  motion: RenkonMotion,
  hoverAnimate: boolean,
): string | undefined => {
  const classes: string[] = [];
  if (motion === "enter") classes.push("renkon-draw");
  else if (motion === "loop") classes.push("renkon-breath");

  if (hoverAnimate && motion !== "loop") {
    classes.push("renkon-hover-breath-circle");
  }
  return classes.length > 0 ? classes.join(" ") : undefined;
};

const circleStyle = (
  motion: RenkonMotion,
  len: number,
  enterDelay: number,
  loopDelay: number,
): CircleMotionStyle => ({
  "--renkon-len": len,
  "--renkon-delay": `${motion === "loop" ? loopDelay : enterDelay}ms`,
  "--renkon-loop-delay": `${loopDelay}ms`,
});

const Circles = ({
  stroke,
  strokeWidth,
  opacity,
  motion = "none",
  hoverAnimate = false,
}: CirclesProps) => (
  <g
    fill="none"
    stroke={stroke}
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    opacity={opacity}
  >
    <circle
      cx={CX}
      cy={CY}
      r={OUTER_R}
      vectorEffect="nonScalingStroke"
      className={circleClass(motion, hoverAnimate)}
      style={circleStyle(motion, OUTER_LEN, DELAY_OUTER, LOOP_DELAY_OUTER)}
    />
    {ALL_HOLES.map((h) => (
      <circle
        key={`${h.cx}-${h.cy}`}
        cx={h.cx}
        cy={h.cy}
        r={h.r}
        vectorEffect="nonScalingStroke"
        className={circleClass(motion, hoverAnimate)}
        style={circleStyle(motion, HOLE_LEN, h.enterDelay, h.loopDelay)}
      />
    ))}
  </g>
);

type RenkonMarkSvgProps = React.ComponentPropsWithoutRef<"svg"> & {
  motion?: RenkonMotion;
  hoverAnimate?: boolean;
};

type EtchFilterProps = {
  id: string;
};

const EtchFilter = ({ id }: EtchFilterProps) => (
  <filter
    id={id}
    x="-20%"
    y="-20%"
    width="140%"
    height="140%"
    colorInterpolationFilters="sRGB"
  >
    <feTurbulence
      type="fractalNoise"
      baseFrequency="0.045"
      numOctaves={3}
      result="noise"
    />
    <feDisplacementMap
      in="SourceGraphic"
      in2="noise"
      scale={2.2}
      xChannelSelector="R"
      yChannelSelector="G"
      result="displaced"
    />
    <feDropShadow
      dx="0"
      dy="0.7"
      stdDeviation="0.4"
      floodColor="#000"
      floodOpacity="0.6"
    />
    <feDropShadow
      dx="0"
      dy="-0.4"
      stdDeviation="0.3"
      floodColor="#fff"
      floodOpacity="0.28"
    />
  </filter>
);

/**
 * Lotus-root (renkon) mark — dense monoline, etched for stone.
 * Non-scaling stroke keeps ~2.4px optical weight at any size (sidebar + watermark).
 * Loop mode drops etch for a clean spinner at small sizes.
 */
const RenkonMarkSvg = ({
  className,
  motion = "enter",
  hoverAnimate = false,
  ...props
}: RenkonMarkSvgProps) => {
  const etchId = useId().replace(/:/g, "");
  const filterId = `renkon-etch-${etchId}`;

  if (motion === "loop") {
    return (
      <svg
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden
        className={className}
        {...props}
      >
        <title>Loading</title>
        {/* Faint full mark — structure stays readable while ink breathes */}
        <Circles stroke="currentColor" strokeWidth={2.45} opacity={0.14} />
        <Circles stroke="currentColor" strokeWidth={2.45} motion="loop" />
      </svg>
    );
  }

  const animateEnter = motion === "enter";

  return (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      className={className}
      {...props}
    >
      <title>RenkonOS mark</title>
      <defs>
        <EtchFilter id={filterId} />
      </defs>

      {/* Recessed carve — offset dark under-stroke */}
      <g transform="translate(1 1.25)" aria-hidden>
        <Circles
          stroke="currentColor"
          strokeWidth={2.8}
          opacity={0.28}
          motion={animateEnter ? "enter" : "none"}
          hoverAnimate={hoverAnimate}
        />
      </g>

      {/* Lit monoline */}
      <g filter={`url(#${filterId})`}>
        <Circles
          stroke="currentColor"
          strokeWidth={2.45}
          motion={animateEnter ? "enter" : "none"}
          hoverAnimate={hoverAnimate}
        />
      </g>
    </svg>
  );
};

const LogoRoot = tw.div(
  [
    "relative aspect-square shrink-0 flex-none select-none",
    "flex items-center justify-center text-foreground",
  ],
  {
    variants: {
      $size: {
        default: "size-9",
        sm: "size-5",
        fill: "size-full",
      },
    },
    defaultVariants: {
      $size: "default",
    },
  },
);

const useRenkonHoverAnimate = (
  enabled: boolean,
  onMouseEnter?: React.MouseEventHandler<HTMLDivElement>,
) => {
  const [isAnimating, setIsAnimating] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    },
    [],
  );

  const handleMouseEnter = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      onMouseEnter?.(e);

      if (!enabled || timerRef.current !== null) {
        return;
      }

      setIsAnimating(true);
      timerRef.current = setTimeout(() => {
        setIsAnimating(false);
        timerRef.current = null;
      }, CYCLE_DURATION_MS);
    },
    [enabled, onMouseEnter],
  );

  return {
    isAnimating,
    handleMouseEnter,
  };
};

type RenkonLogoProps = React.ComponentPropsWithoutRef<"div"> &
  VariantProps<typeof LogoRoot> & {
    /**
     * Mark motion. `true` / omit = one-shot enter draw; `false` = static;
     * `"loop"` = continuous breath (spinner).
     */
    $animate?: boolean | "loop";
    /**
     * Microinteraction: cycles loading spinner animation keyframes on hover/focus.
     * Defaults to true when $animate is not "loop".
     */
    $hoverAnimate?: boolean;
  };

/** Japandi renkon mark (app mark). */
export const RenkonLogo = ({
  className,
  $size = "default",
  $animate = true,
  $hoverAnimate = true,
  onMouseEnter,
  ...props
}: RenkonLogoProps) => {
  const canHoverAnimate = $hoverAnimate && $animate !== "loop";
  const { isAnimating, handleMouseEnter } = useRenkonHoverAnimate(
    canHoverAnimate,
    onMouseEnter,
  );

  return (
    <LogoRoot
      $size={$size}
      data-slot="renkon-logo"
      onMouseEnter={handleMouseEnter}
      {...props}
      className={className}
    >
      <RenkonMarkSvg
        className="size-full"
        motion={resolveRenkonMotion($animate)}
        hoverAnimate={isAnimating}
      />
    </LogoRoot>
  );
};
