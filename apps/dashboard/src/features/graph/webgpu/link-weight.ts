import type { GraphLink } from "../types";

/**
 * Rendering clamp for feedback-learned weights (unbounded upstream):
 * absent = baseline 1; [0.5, 4] keeps one runaway edge from dominating
 * layout pull or brightness.
 */
export const MAX_LINK_WEIGHT = 4;
const MIN_LINK_WEIGHT = 0.5;

export const clampedLinkWeight = (link: GraphLink): number =>
  Math.min(Math.max(link.weight ?? 1, MIN_LINK_WEIGHT), MAX_LINK_WEIGHT);
