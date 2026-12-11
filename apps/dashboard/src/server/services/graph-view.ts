import { getDashboardServices } from "~/server/agent/services";
import { unwrapOrThrow } from "./unwrap";

export type GraphData = {
  nodes: Array<{ id: string; name: string; type?: string }>;
  links: Array<{
    source: string;
    target: string;
    type?: string;
    /** Evidence-inferred edge (e.g. CO_OCCURS) — rendered dashed. */
    inferred?: boolean;
    /** Feedback-learned edge weight; drives rendered thickness. */
    weight?: number;
    /** Extraction confidence in [0,1]. */
    confidence?: number;
    /** Former-fact cutoff; when set and in the past, the edge is "former". */
    validTo?: string | null;
  }>;
};

export type GraphView = GraphData & {
  /**
   * Entity the returned neighborhood is centered on, or null when the whole
   * graph was returned. On large workspaces with no explicit focus this is
   * the auto-picked most-connected seed; the client promotes it to the URL
   * `focus` so the focus chip + hop controls light up.
   */
  seedId: string | null;
  /** Total entities in the workspace — for "showing N of M" + seeding hints. */
  totalEntities: number;
  /** True when `nodes` is a neighborhood subset rather than the whole graph. */
  truncated: boolean;
};

/**
 * Workspaces with at most this many entities load the full graph. The
 * WebGPU renderer draws instanced and runs its force layout in a Web
 * Worker, so a few thousand nodes stay smooth; above this the view
 * falls back to a seeded neighborhood so a 50k-entity workspace never
 * ships the whole hairball to the browser. (The 2D canvas fallback
 * gets sluggish past ~2k, but it only serves browsers without WebGL2.)
 */
export const FULL_GRAPH_NODE_THRESHOLD = 5000;

export type GraphViewOptions = {
  /** Seed entity to center the neighborhood on; absent = default view. */
  focus?: string | null;
  /** Hop depth for the neighborhood. */
  hops: number;
};

/** Nodes + links for a workspace, optionally restricted to `ids`. */
async function fetchGraphData(
  workspaceId: string,
  ids?: string[],
): Promise<GraphData> {
  const services = await getDashboardServices();
  const [entityRows, relationRows] = await Promise.all([
    unwrapOrThrow(services.entityRepo.listGraphNodes(workspaceId, ids)),
    unwrapOrThrow(services.relationRepo.listGraphLinks(workspaceId, ids)),
  ]);
  const nodes = entityRows.map((e) => ({
    id: e.id,
    name: e.name,
    type: e.type,
  }));
  const links = relationRows.map((r) => ({
    source: r.fromId,
    target: r.toId,
    type: r.type,
    inferred: (r.metadata as Record<string, unknown> | null)?.inferred === true,
    weight: r.weight,
    confidence: r.confidence,
    validTo: r.validTo ? r.validTo.toISOString() : null,
  }));
  return { nodes, links };
}

export const getGraphData = async (workspaceId: string): Promise<GraphData> =>
  fetchGraphData(workspaceId);

/**
 * The graph view for a workspace, choosing between the full graph and a
 * seeded neighborhood:
 *   - explicit `focus` → the `hops`-hop neighborhood around it;
 *   - else small workspace (≤ {@link FULL_GRAPH_NODE_THRESHOLD}) → full graph;
 *   - else → neighborhood around the most-connected entity.
 * The single source of truth for what the graph route renders.
 */
export async function getGraphView(
  workspaceId: string,
  opts: GraphViewOptions,
): Promise<GraphView> {
  const totalEntities = await countEntities(workspaceId);

  if (opts.focus) {
    const data = await getGraphNeighborhood(workspaceId, opts.focus, opts.hops);
    return { ...data, seedId: opts.focus, totalEntities, truncated: true };
  }

  if (totalEntities <= FULL_GRAPH_NODE_THRESHOLD) {
    const data = await getGraphData(workspaceId);
    return { ...data, seedId: null, totalEntities, truncated: false };
  }

  const seedId = await getMostConnectedEntityId(workspaceId);
  if (!seedId) {
    return {
      nodes: [],
      links: [],
      seedId: null,
      totalEntities,
      truncated: false,
    };
  }
  const data = await getGraphNeighborhood(workspaceId, seedId, opts.hops);
  return { ...data, seedId, totalEntities, truncated: true };
}

/** Number of entities in a workspace — drives the full-vs-neighborhood threshold. */
export async function countEntities(workspaceId: string): Promise<number> {
  const services = await getDashboardServices();
  return unwrapOrThrow(services.entityRepo.countForWorkspace(workspaceId));
}

/**
 * Highest-degree entity in a workspace, the default seed for the graph view
 * on large workspaces. Delegates to
 * [RelationRepository.mostConnectedEntityId](packages/storage/relation-repository.ts).
 */
export async function getMostConnectedEntityId(
  workspaceId: string,
): Promise<string | null> {
  const services = await getDashboardServices();
  return unwrapOrThrow(
    services.relationRepo.mostConnectedEntityId(workspaceId),
  );
}

/**
 * The `hops`-hop neighborhood around `seedId`: every entity reachable
 * within `hops` relations (via the recursive CTE in
 * [RelationRepository.neighborhoodEntityIds](packages/storage/relation-repository.ts)),
 * plus all relations *among* that set. So a 50k-entity workspace returns
 * only the small local subgraph instead of the whole hairball. The seed is
 * always present (depth 0), even when it has no relations.
 */
export async function getGraphNeighborhood(
  workspaceId: string,
  seedId: string,
  hops: number,
): Promise<GraphData> {
  const services = await getDashboardServices();
  const ids = await unwrapOrThrow(
    services.relationRepo.neighborhoodEntityIds(workspaceId, seedId, hops),
  );
  return ids.length === 0
    ? { nodes: [], links: [] }
    : fetchGraphData(workspaceId, ids);
}
