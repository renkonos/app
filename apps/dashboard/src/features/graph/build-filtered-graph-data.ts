import { createTypeColorScale } from "./get-node-color";
import {
  type GraphForceGraphData,
  type GraphLink,
  type GraphNode,
  type GraphNodeInput,
  type GraphPayload,
  linkEndpointId,
} from "./types";
import type {
  FilteredGraphData,
  FocusOptions,
} from "./use-filtered-graph-data";

const typeOf = (n: GraphNodeInput): string => n.type ?? "Entity";

/**
 * Ids in the largest connected component. A force layout gives disconnected
 * components no mutual attraction, so it flings them to arbitrary distances —
 * they own the bounding box and squeeze the real graph into a smudge that
 * "fit to view" can't rescue. The main component is the default view; the rest
 * stay one toggle away.
 */
function largestComponentIds(
  nodes: GraphNode[],
  links: GraphLink[],
): Set<string> {
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = parent.get(id) ?? id;
    while (root !== (parent.get(root) ?? root)) root = parent.get(root) ?? root;
    parent.set(id, root);
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  for (const n of nodes) parent.set(n.id, n.id);
  for (const l of links)
    union(linkEndpointId(l.source), linkEndpointId(l.target));

  const members = new Map<string, string[]>();
  for (const n of nodes) {
    const root = find(n.id);
    const group = members.get(root);
    if (group) group.push(n.id);
    else members.set(root, [n.id]);
  }

  let largest: string[] = [];
  for (const group of members.values()) {
    if (group.length > largest.length) largest = group;
  }
  return new Set(largest);
}

/** Links whose endpoints both survived a node filter. */
const linksWithin = (links: GraphLink[], visible: Set<string>): GraphLink[] =>
  links.filter(
    (l) =>
      visible.has(linkEndpointId(l.source)) &&
      visible.has(linkEndpointId(l.target)),
  );

function bfsNeighborhood(
  startId: string,
  hops: number,
  links: GraphLink[],
): Set<string> {
  const adj = new Map<string, Set<string>>();
  for (const l of links) {
    const s = linkEndpointId(l.source);
    const t = linkEndpointId(l.target);
    if (!adj.has(s)) adj.set(s, new Set());
    if (!adj.has(t)) adj.set(t, new Set());
    adj.get(s)?.add(t);
    adj.get(t)?.add(s);
  }
  const visited = new Set<string>([startId]);
  let frontier: string[] = [startId];
  for (let h = 0; h < hops; h++) {
    const next: string[] = [];
    for (const id of frontier) {
      const neighbors = adj.get(id);
      if (!neighbors) continue;
      for (const n of neighbors) {
        if (!visited.has(n)) {
          visited.add(n);
          next.push(n);
        }
      }
    }
    if (next.length === 0) break;
    frontier = next;
  }
  return visited;
}

/**
 * Decorates loader nodes/links for force-graph rendering (degree-driven
 * `val`, type color, defaults). Depends on the loader payload alone so
 * the produced object identities stay stable across search/focus
 * changes — react-force-graph stores simulation coordinates on these
 * objects, and fresh copies per keystroke would re-run the layout.
 */
export function decorateGraphData(
  initialGraphData: GraphPayload,
): GraphForceGraphData {
  const degree = new Map<string, number>();
  for (const l of initialGraphData.links) {
    degree.set(l.source, (degree.get(l.source) ?? 0) + 1);
    if (l.target !== l.source) {
      degree.set(l.target, (degree.get(l.target) ?? 0) + 1);
    }
  }
  const valFor = (id: string) => 1 + Math.sqrt(degree.get(id) ?? 0);
  // Frequency-ranked palette: common types claim the most distinct
  // hues (count ties break alphabetically so colors are stable).
  const typeCounts = new Map<string, number>();
  for (const n of initialGraphData.nodes) {
    typeCounts.set(typeOf(n), (typeCounts.get(typeOf(n)) ?? 0) + 1);
  }
  const colorFor = createTypeColorScale(
    Array.from(typeCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([t]) => t),
  );
  const nodes: GraphNode[] = initialGraphData.nodes.map((n) => ({
    ...n,
    type: typeOf(n),
    val: valFor(n.id),
    color: colorFor(typeOf(n)),
    degree: degree.get(n.id) ?? 0,
  }));
  const now = Date.now();
  const links: GraphLink[] = initialGraphData.links.map((l) => ({
    ...l,
    type: l.type ?? "RELATED",
    // Precompute the former flag once per data change so the canvas style
    // callbacks (run per-frame) don't re-parse the date every render.
    former: l.validTo != null && new Date(l.validTo).getTime() <= now,
  }));
  return { nodes, links };
}

/**
 * Filters an already-decorated graph by search/focus. Only ever
 * subsets `base` — node and link references pass through untouched so
 * force-graph keeps their simulation coordinates.
 */
export function buildFilteredGraphData(
  base: GraphForceGraphData,
  nodeSearch: string,
  focus: FocusOptions,
  showIsolated = false,
): FilteredGraphData {
  const { links } = base;
  // Default view is the main component; an explicit name search still reaches
  // outliers, since that's deliberate intent.
  const mainIds = largestComponentIds(base.nodes, links);
  const isolatedCount = base.nodes.length - mainIds.size;
  const nodes =
    showIsolated || nodeSearch.length > 0
      ? base.nodes
      : base.nodes.filter((n) => mainIds.has(n.id));

  const matchedIds = nodeSearch
    ? new Set(
        nodes
          .filter((n) =>
            n.name.toLowerCase().includes(nodeSearch.toLowerCase()),
          )
          .map((n) => n.id),
      )
    : new Set<string>();

  // An unresolvable focus id (stale URL, workspace switch) would BFS to
  // just the missing id and blank the graph — treat it as no-focus.
  const focusNodeId =
    focus.focusNodeId && nodes.some((n) => n.id === focus.focusNodeId)
      ? focus.focusNodeId
      : null;

  if (focusNodeId) {
    const visible = bfsNeighborhood(focusNodeId, focus.focusHops, links);
    return {
      nodes: nodes.filter((n) => visible.has(n.id)),
      links: linksWithin(links, visible),
      matchedIds,
      isolatedCount,
    };
  }

  if (matchedIds.size === 0) {
    if (nodes === base.nodes)
      return { nodes, links, matchedIds, isolatedCount };
    // Links whose endpoints were filtered out would resurrect those nodes in
    // force-graph, so the edge set has to be subset alongside the node set.
    const visible = new Set(nodes.map((n) => n.id));
    return {
      nodes,
      links: linksWithin(links, visible),
      matchedIds,
      isolatedCount,
    };
  }

  const visibleIds = new Set(matchedIds);
  for (const l of links) {
    const s = linkEndpointId(l.source);
    const t = linkEndpointId(l.target);
    if (matchedIds.has(s)) visibleIds.add(t);
    if (matchedIds.has(t)) visibleIds.add(s);
  }
  return {
    nodes: nodes.filter((n) => visibleIds.has(n.id)),
    links: linksWithin(links, visibleIds),
    matchedIds,
    isolatedCount,
  };
}
