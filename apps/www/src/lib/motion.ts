/**
 * Shared playback helpers for the landing's self-advancing figures: they only
 * move while on screen, and never under reduced motion.
 */
import { type CSSProperties, type RefObject, useEffect, useState } from "react";

type InkStyle = CSSProperties & {
  "--ink": number;
};

/**
 * Stagger slot for an `ink-draw` / `ink-fade` mark inside a `data-inked`
 * figure; each step is one beat (see global.css).
 */
export const ink = (step: number): InkStyle => ({ "--ink": step });

export const prefersStill = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Whether the element is on screen; false until the first observation. */
export const useVisible = (rootRef: RefObject<HTMLElement | null>): boolean => {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const seen = new IntersectionObserver(([entry]) =>
      setVisible(entry?.isIntersecting ?? false),
    );
    seen.observe(root);
    return () => seen.disconnect();
  }, [rootRef]);
  return visible;
};
