import { useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";

/** nprogress `minimum` — first visible amount, so short loads still register. */
const MINIMUM = 0.08;
/** nprogress caps below 1 while pending; only `done()` reaches 1. */
const CEILING = 0.994;
/** nprogress `trickleSpeed` — one lurch per tick, not per frame. */
const TRICKLE_SPEED_MS = 200;
/** nprogress `speed` — bar transition, and the hold before the fade. */
const SPEED_MS = 200;

/**
 * nprogress' banded increment: fast early, asymptotically slow near the end,
 * jittered so two loads never look identical.
 */
const trickleAmount = (n: number): number => {
  if (n < 0.2) return 0.1 * Math.random();
  if (n < 0.5) return 0.04 * Math.random();
  if (n < 0.8) return 0.02 * Math.random();
  if (n < 0.99) return 0.005 * Math.random();
  return 0;
};

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export type RouteProgress = {
  /** 0..1 fill ratio. */
  progress: number;
  /** False once the bar is done — drives the fade-out, then the reset. */
  visible: boolean;
};

/**
 * Classic nprogress behaviour driven by the router: start at `MINIMUM`, trickle
 * in banded random steps on a 200ms interval, cap below 1 while pending, then
 * kick to 1 and fade once the navigation resolves.
 *
 * Reduced motion opts out — nothing is shown, no timers run.
 */
export const useRouteProgress = (): RouteProgress => {
  const status = useRouterState({ select: (s) => s.status });
  const [progress, setProgress] = useState(0);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (prefersReducedMotion()) return;

    if (status === "pending") {
      setVisible(true);
      setProgress(MINIMUM);
      const trickle = setInterval(() => {
        setProgress((n) => Math.min(n + trickleAmount(n), CEILING));
      }, TRICKLE_SPEED_MS);
      return () => clearInterval(trickle);
    }

    // Idle: complete only a bar that actually started (skips first mount).
    setProgress((n) => (n > 0 ? 1 : n));
    // Hold the full bar for one `speed`, fade, then rewind once invisible.
    const hide = setTimeout(() => setVisible(false), SPEED_MS);
    const reset = setTimeout(() => setProgress(0), SPEED_MS * 2);

    return () => {
      clearTimeout(hide);
      clearTimeout(reset);
    };
  }, [status]);

  return { progress, visible };
};
