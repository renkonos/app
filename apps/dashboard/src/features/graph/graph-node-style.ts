import type { GraphNode } from "./types";

const canvasColorCache = new Map<string, string>();
let canvasColorResolverElement: HTMLElement | null = null;

export const graphNodeRadius = (node: GraphNode): number =>
  1 + 2 * (node.val ?? 1);

/**
 * Live document appearance — same signal CSS vars and the graph
 * color cache key off. Prefer this over React theme state: color
 * mode applies `.dark` in an effect, so React can race ahead of DOM.
 */
export function getDocumentAppearanceKey(): string {
  if (typeof document === "undefined") return "server";

  const root = document.documentElement;
  return `${root.getAttribute("data-theme") ?? "default"}:${root.classList.contains("dark") ? "dark" : "light"}`;
}

function getCanvasColorResolverElement(): HTMLElement {
  if (canvasColorResolverElement) return canvasColorResolverElement;

  const element = document.createElement("span");
  element.setAttribute("aria-hidden", "true");
  element.style.position = "absolute";
  element.style.pointerEvents = "none";
  element.style.visibility = "hidden";
  document.documentElement.appendChild(element);
  canvasColorResolverElement = element;
  return element;
}

/**
 * Drops every resolved color so the next paint re-reads CSS variables.
 * Called on theme change — cheaper than remounting the canvas, which
 * would throw away simulation state.
 */
export function clearGraphCanvasColorCache(): void {
  canvasColorCache.clear();
}

export function resolveGraphCanvasColor(color: string): string {
  if (typeof document === "undefined") {
    return color;
  }

  const cacheKey = `${getDocumentAppearanceKey()}:${color}`;
  const cached = canvasColorCache.get(cacheKey);
  if (cached) return cached;

  const resolver = getCanvasColorResolverElement();
  resolver.style.color = "";
  resolver.style.color = color;
  const resolved = getComputedStyle(resolver).color || color;
  canvasColorCache.set(cacheKey, resolved);
  return resolved;
}
