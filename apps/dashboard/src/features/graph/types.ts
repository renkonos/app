// Loader/API shape (from getGraphData)
export type GraphNodeInput = { id: string; name: string; type?: string };
export type GraphLinkInput = {
  source: string;
  target: string;
  type?: string;
  /** Evidence-inferred edge (CO_OCCURS) — rendered dashed. */
  inferred?: boolean;
  /**
   * Feedback-learned edge weight; drives thickness (2D / 2.5D) and
   * layout pull + brightness (free 3D).
   */
  weight?: number;
  /** Extraction confidence in [0,1]; fades the edge as it drops. */
  confidence?: number;
  /** Former-fact cutoff (ISO); when set and past, the edge is "former". */
  validTo?: string | null;
};

/** Raw nodes/links from the graph loader (+ optional view trust chrome). */
export type GraphPayload = {
  nodes: GraphNodeInput[];
  links: GraphLinkInput[];
  /** Neighborhood seed when truncated; null/absent for full graph. */
  seedId?: string | null;
  /** Workspace entity total — for "showing k of N". */
  totalEntities?: number;
  /** True when `nodes` is a neighborhood subset. */
  truncated?: boolean;
};

// Graph types (extended for viz; x/y set by force-graph at runtime)
export type GraphNode = GraphNodeInput & {
  type: string;
  val: number;
  color: string;
  /** Edge count; 0 means the node is isolated (hidden unless opted in). */
  degree: number;
  x?: number;
  y?: number;
};

/**
 * A link endpoint. Links are built with plain string ids, but
 * react-force-graph hydrates `source`/`target` to node references in
 * place once it ingests the data, so every consumer downstream of the
 * decorate stage must read ids through {@link linkEndpointId}.
 */
export type GraphLinkEndpoint = string | GraphNode;

export type GraphLink = {
  type: string;
  source: GraphLinkEndpoint;
  target: GraphLinkEndpoint;
  inferred?: boolean;
  /**
   * Feedback-learned edge weight; drives thickness (2D / 2.5D) and
   * layout pull + brightness (free 3D).
   */
  weight?: number;
  /** Extraction confidence in [0,1]; fades the edge as it drops. */
  confidence?: number;
  /** Precomputed at decorate time: `validTo` is set and in the past. */
  former?: boolean;
};

/** Prepared graph for force-graph rendering */
export type GraphForceGraphData = {
  nodes: GraphNode[];
  links: GraphLink[];
};

export type ViewportDimensions = {
  width: number;
  height: number;
};

/**
 * Renderer-agnostic camera/engine surface the page chrome drives.
 * The 2D canvas adapts ForceGraphMethods onto it; the WebGPU renderer
 * implements it natively — HUD/selection code never sees the renderer.
 */
export type GraphViewController = {
  zoomIn: () => void;
  zoomOut: () => void;
  zoomToFit: (ms?: number, padding?: number) => void;
  /** Center + close in on a node (3D reads the node's own coordinates). */
  centerOnNode: (node: GraphNode, ms?: number) => void;
  /** Kick the render/simulation loop (e.g. after a theme change). */
  resumeAnimation: () => void;
};

/** Reads the stable node id off an endpoint, hydrated or not. */
export const linkEndpointId = (endpoint: GraphLinkEndpoint): string =>
  typeof endpoint === "string" ? endpoint : endpoint.id;

/**
 * The endpoint as a hydrated node, or null while force-graph hasn't
 * resolved the string id yet.
 */
export const linkEndpointNode = (
  endpoint: GraphLinkEndpoint,
): GraphNode | null => (typeof endpoint === "string" ? null : endpoint);
