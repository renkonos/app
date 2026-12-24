import type { ViewportDimensions } from "../types";

/**
 * Minimum bounding-sphere radius (world units) before zoom-to-fit is
 * allowed. Below this the layout is still piled at the origin (or a
 * single node) and framing it produces the "one giant node" zoom.
 */
export const MIN_FIT_SPREAD = 8;

export const isSpreadEnoughForFit = (radius: number): boolean =>
  radius >= MIN_FIT_SPREAD;

/**
 * Radius to frame so the whole sphere fits the viewport. The camera's field of
 * view is vertical, so a portrait screen shows less of the graph sideways.
 */
export const fitRadius = (
  radius: number,
  { width, height }: ViewportDimensions,
): number => radius / Math.min(1, Math.max(width, 1) / Math.max(height, 1));
