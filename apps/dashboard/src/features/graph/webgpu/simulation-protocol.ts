/**
 * postMessage protocol between the runtime's simulation bridge and the
 * layout worker. The worker never sees graph domain objects — nodes
 * arrive as position seeds + collide radii, links as index pairs with
 * precomputed rest distances — so the whole graph model stays on the
 * main thread and messages stay structured-clone cheap.
 */

export type SimWorkerSeed = {
  x?: number;
  y?: number;
  z?: number;
  /** Collide radius (node radius + padding), precomputed by the bridge. */
  radius: number;
};

export type SimWorkerLinkSpec = {
  /** Index into the init nodes array (d3's default id accessor). */
  source: number;
  target: number;
  /** Rest distance, weight-scaled by the bridge. */
  distance: number;
};

/** Force dimensionality — 2 = flat 2.5D topology; 3 = free-Z orbit layout. */
export type SimNumDimensions = 2 | 3;

export type SimWorkerInit = {
  type: "init";
  /** Bridge-side counter; responses carrying a stale one are dropped. */
  generation: number;
  /** 2 = flat 2.5D; 3 = free-Z (default when absent from callers). */
  numDimensions: SimNumDimensions;
  nodes: SimWorkerSeed[];
  links: SimWorkerLinkSpec[];
};

export type SimWorkerResponse =
  | {
      type: "positions";
      generation: number;
      /** xyz triples in init node order; buffer is transferred. */
      positions: Float32Array;
    }
  | { type: "settled"; generation: number };
