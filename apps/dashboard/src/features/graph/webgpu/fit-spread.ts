/**
 * Minimum bounding-sphere radius (world units) before zoom-to-fit is
 * allowed. Below this the layout is still piled at the origin (or a
 * single node) and framing it produces the "one giant node" zoom.
 */
export const MIN_FIT_SPREAD = 8;

export const isSpreadEnoughForFit = (radius: number): boolean =>
  radius >= MIN_FIT_SPREAD;
