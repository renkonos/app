import { graphNodeRadius } from "../draw-graph-node-canvas";
import {
  type GraphLink,
  type GraphLinkEndpoint,
  type GraphNode,
  linkEndpointId,
  linkEndpointNode,
} from "../types";
import { clampedLinkWeight } from "./link-weight";
import type {
  SimNumDimensions,
  SimWorkerInit,
  SimWorkerLinkSpec,
  SimWorkerResponse,
  SimWorkerSeed,
} from "./simulation-protocol";

/**
 * Simulation coordinates live on the shared decorated node objects
 * (same contract as react-force-graph), so positions survive
 * search/focus subsetting upstream.
 */
export type GraphSimNode = GraphNode & {
  z?: number;
  vx?: number;
  vy?: number;
  vz?: number;
};

/**
 * The simulation runs on the shared decorated node objects, so link
 * endpoints hydrate to {@link GraphSimNode} in place; this narrows the
 * cast to one spot for every consumer that needs z.
 */
export const simEndpointNode = (
  endpoint: GraphLinkEndpoint,
): GraphSimNode | null => linkEndpointNode(endpoint) as GraphSimNode | null;

const LINK_DISTANCE_FLAT = 48;
const LINK_DISTANCE_3D = 40;

/**
 * Layout-as-encoding: feedback-learned weight shortens the edge so
 * strongly related entities physically cluster (baseline 1 → rest
 * distance, weight 4 → half). Sub-baseline weights push slightly apart.
 * Flat layouts use a slightly longer baseline so plane topology breathes.
 */
const linkDistance = (link: GraphLink, flat: boolean): number => {
  const baseline = flat ? LINK_DISTANCE_FLAT : LINK_DISTANCE_3D;
  return baseline / Math.sqrt(clampedLinkWeight(link));
};

/**
 * Bridge to the d3-force-3d layout running in a Web Worker, so layout
 * cost never blocks rendering or input at large node counts. Same
 * surface the render loop always drove: `setData` (re)starts a layout,
 * `tick()` applies the latest worker snapshot onto the shared node
 * objects once per frame, `onSettle` fires after the final snapshot.
 */
export class GraphSimulation {
  private worker: Worker | null = null;
  private nodes: GraphSimNode[] = [];
  private generation = 0;
  private pendingPositions: Float32Array | null = null;
  private pendingSettle = false;
  private numDimensions: SimNumDimensions = 3;

  constructor(private readonly onSettle: () => void) {}

  /** Switch force dimensionality; takes effect on the next `setData`. */
  setNumDimensions(numDimensions: SimNumDimensions): void {
    this.numDimensions = numDimensions;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    this.worker = new Worker(
      new URL("./simulation.worker.ts", import.meta.url),
      { type: "module" },
    );
    this.worker.onmessage = (event: MessageEvent<SimWorkerResponse>) => {
      const message = event.data;
      if (message.generation !== this.generation) return;
      if (message.type === "positions") {
        // Latest snapshot wins; skipped intermediates just mean the
        // worker out-ticked the render loop.
        this.pendingPositions = message.positions;
      } else {
        this.pendingSettle = true;
      }
    };
    return this.worker;
  }

  /**
   * Hydrates link endpoints in place (the worker replaced d3's
   * main-thread hydration, so the bridge owns that contract now) and
   * ships seeds + index-pair links to the worker.
   */
  setData(nodes: GraphSimNode[], links: GraphLink[]): void {
    this.nodes = nodes;
    this.pendingPositions = null;
    this.pendingSettle = false;
    this.generation += 1;

    const indexById = new Map(nodes.map((n, i) => [n.id, i] as const));
    const linkSpecs: SimWorkerLinkSpec[] = [];
    for (const link of links) {
      const source = indexById.get(linkEndpointId(link.source));
      const target = indexById.get(linkEndpointId(link.target));
      if (source === undefined || target === undefined) continue;
      link.source = nodes[source];
      link.target = nodes[target];
      linkSpecs.push({
        source,
        target,
        distance: linkDistance(link, this.numDimensions === 2),
      });
    }
    const seeds: SimWorkerSeed[] = nodes.map((n) => ({
      x: n.x,
      y: n.y,
      z: n.z,
      radius: graphNodeRadius(n) + 1,
    }));
    const init: SimWorkerInit = {
      type: "init",
      generation: this.generation,
      numDimensions: this.numDimensions,
      nodes: seeds,
      links: linkSpecs,
    };
    this.ensureWorker().postMessage(init);
  }

  /** Applies the latest worker snapshot; true when positions advanced. */
  tick(): boolean {
    const positions = this.pendingPositions;
    this.pendingPositions = null;
    if (positions) {
      const count = Math.min(this.nodes.length, positions.length / 3);
      for (let i = 0; i < count; i++) {
        const n = this.nodes[i];
        n.x = positions[i * 3];
        n.y = positions[i * 3 + 1];
        n.z = positions[i * 3 + 2];
      }
    }
    if (this.pendingSettle) {
      this.pendingSettle = false;
      this.onSettle();
    }
    return positions !== null;
  }

  stop(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
