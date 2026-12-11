import type { GraphNode } from "./types";

export type DrawGraphNodeOptions = {
  /**
   * Selection is tracked by id, not object identity — node objects are
   * rebuilt when filters change and a stale reference would silently
   * deselect.
   */
  selectedNodeId: string | null;
  /**
   * IDs that directly matched the active search. Empty set = no search
   * active (every node draws in default style). When non-empty,
   * non-matched nodes dim and matched ones get a brighter ring.
   */
  matchedIds: Set<string>;
};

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

/** Custom 2D canvas paint for force-graph nodes (x/y set by force-graph at runtime) */
export function drawGraphNodeCanvas(
  node: GraphNode,
  ctx: CanvasRenderingContext2D,
  globalScale: number,
  options: DrawGraphNodeOptions,
): void {
  const { selectedNodeId, matchedIds } = options;
  const label = node.name;
  const fontSize = 12 / globalScale;
  ctx.font = `${fontSize}px Sans-Serif`;
  const textWidth = ctx.measureText(label).width;
  const bckgDimensions = [textWidth, fontSize].map((n) => n + fontSize * 0.2);

  const color = resolveGraphCanvasColor(node.color ?? "var(--chart-1)");
  const x = node.x ?? 0;
  const y = node.y ?? 0;

  // val drives radius — sqrt'd in the hook, so a 1px floor + 2px coefficient
  // gives leaves r≈3 and 100-degree hubs r≈11.
  const radius = graphNodeRadius(node);

  const searchActive = matchedIds.size > 0;
  const isMatch = matchedIds.has(node.id);
  // Non-matches dim while a search is running so matches read as the
  // signal and neighbors as the context.
  const alpha = !searchActive || isMatch ? 1 : 0.25;

  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI, false);
  ctx.fill();

  ctx.strokeStyle = color;
  ctx.lineWidth = 1 / globalScale;
  ctx.stroke();

  // Bright ring on direct search matches so they pop out of the
  // 1-hop neighborhood that got pulled in for context.
  if (isMatch) {
    ctx.strokeStyle = resolveGraphCanvasColor("var(--ring)");
    ctx.lineWidth = 1.5 / globalScale;
    ctx.beginPath();
    ctx.arc(x, y, radius + 2, 0, 2 * Math.PI, false);
    ctx.stroke();
  }

  if (globalScale > 1.5 || node.id === selectedNodeId || isMatch) {
    ctx.fillStyle = resolveGraphCanvasColor("var(--popover)");
    ctx.fillRect(
      x - bckgDimensions[0] / 2,
      y - bckgDimensions[1] / 2 - 8 - radius,
      bckgDimensions[0],
      bckgDimensions[1],
    );

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.fillText(label, x, y - 8 - radius);
  }

  ctx.globalAlpha = 1;
}
