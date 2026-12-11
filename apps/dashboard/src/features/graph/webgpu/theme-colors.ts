import { type Color, SRGBColorSpace } from "three/webgpu";
import { resolveGraphCanvasColor } from "../draw-graph-node-canvas";

/** sRGB floats in [0,1]. */
export type Rgb = readonly [number, number, number];

const rgbCache = new Map<string, Rgb>();
let readbackContext: CanvasRenderingContext2D | null = null;

function getReadbackContext(): CanvasRenderingContext2D | null {
  if (readbackContext) return readbackContext;
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  readbackContext = canvas.getContext("2d", { willReadFrequently: true });
  return readbackContext;
}

/** Theme changed — resolved values are stale. */
export function clearThemeColorCache(): void {
  rgbCache.clear();
}

/**
 * Resolves any CSS color (vars, color-mix, oklch) to sRGB floats via a
 * 1px canvas readback — getComputedStyle can serialize modern syntax
 * that three's Color.setStyle can't parse, the 2D rasterizer always can.
 */
export function resolveCssColorRgb(cssColor: string): Rgb {
  const resolved = resolveGraphCanvasColor(cssColor);
  const cached = rgbCache.get(resolved);
  if (cached) return cached;

  const ctx = getReadbackContext();
  if (!ctx) return [1, 1, 1];
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = resolved;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  const rgb: Rgb = [r / 255, g / 255, b / 255];
  rgbCache.set(resolved, rgb);
  return rgb;
}

/** Resolves a CSS color straight into a three Color (as sRGB). */
export function setColorFromCss(target: Color, cssColor: string): Color {
  const [r, g, b] = resolveCssColorRgb(cssColor);
  return target.setRGB(r, g, b, SRGBColorSpace);
}
