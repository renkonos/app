import { V } from "@authaz/vorpal-ts/fn";

/**
 * Pure label-placement math for the WebGPU renderer's HTML overlay.
 * The runtime projects node positions to screen space and culls
 * behind-camera nodes before building candidates; this module decides
 * which of the remaining candidates earn a label and how it fades.
 */

export type LabelCandidate = {
  id: string;
  name: string;
  /** Raw CSS color (labels render in DOM, so modern syntax is fine). */
  color: string;
  /** Screen position in px, canvas-local. */
  sx: number;
  sy: number;
  /** Projected node radius in px — the 3D analog of 2D zoom scale. */
  projRadius: number;
  /** Selected, search-matched, or hovered — always labeled. */
  emphasized: boolean;
};

export type LabelPlacement = {
  id: string;
  name: string;
  color: string;
  sx: number;
  sy: number;
  opacity: number;
  fontSize: number;
};

export type LabelLayoutOptions = {
  /** Hard cap so dense graphs don't wallpaper the canvas. */
  maxLabels?: number;
  /** Non-emphasized nodes need at least this projected radius. */
  minProjRadius?: number;
  /** Px of slack beyond the viewport before a label culls. */
  margin?: number;
};

export type LabelViewport = { width: number; height: number };

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Distant (small) nodes fade so near labels read as the signal. */
const labelOpacity = (c: LabelCandidate, minProjRadius: number): number =>
  c.emphasized
    ? 1
    : clamp(
        0.35 + (0.65 * (c.projRadius - minProjRadius)) / minProjRadius,
        0.35,
        1,
      );

const labelFontSize = (projRadius: number): number =>
  clamp(Math.round(9 + projRadius * 0.35), 10, 14);

export function computeLabelLayout(
  candidates: LabelCandidate[],
  viewport: LabelViewport,
  options: LabelLayoutOptions = {},
): LabelPlacement[] {
  const { maxLabels = 40, minProjRadius = 5, margin = 40 } = options;

  const visible = candidates.filter(
    (c) =>
      c.sx >= -margin &&
      c.sx <= viewport.width + margin &&
      c.sy >= -margin &&
      c.sy <= viewport.height + margin &&
      (c.emphasized || c.projRadius >= minProjRadius),
  );

  // Emphasized labels always survive the cap; the rest compete on size.
  const [emphasized, rest] = V.partition((c) => c.emphasized, visible);
  const bySize = (c: LabelCandidate): number => c.projRadius;
  const ranked = [
    ...V.sortByDesc(bySize, emphasized),
    ...V.sortByDesc(bySize, rest),
  ];

  return ranked.slice(0, maxLabels).map((c) => ({
    id: c.id,
    name: c.name,
    color: c.color,
    sx: c.sx,
    sy: c.sy,
    opacity: labelOpacity(c, minProjRadius),
    fontSize: labelFontSize(c.projRadius),
  }));
}
