/**
 * Minimal typings for d3-force-3d (ships untyped) — only the surface
 * the graph runtime uses. Semantics mirror d3-force with an extra
 * dimension: nodes gain z/vz and the simulation takes numDimensions.
 */
declare module "d3-force-3d" {
  export type SimNodeDatum = {
    index?: number;
    x?: number;
    y?: number;
    z?: number;
    vx?: number;
    vy?: number;
    vz?: number;
    fx?: number | null;
    fy?: number | null;
    fz?: number | null;
  };

  export type SimLinkDatum<N> = {
    source: string | number | N;
    target: string | number | N;
  };

  export type Force = (alpha: number) => void;

  export type LinkForce<N, L extends SimLinkDatum<N>> = Force & {
    id(accessor: (node: N) => string): LinkForce<N, L>;
    links(links: L[]): LinkForce<N, L>;
    distance(distance: number | ((link: L) => number)): LinkForce<N, L>;
    strength(strength: number | ((link: L) => number)): LinkForce<N, L>;
  };

  export type ManyBodyForce = Force & {
    strength(strength: number): ManyBodyForce;
  };

  export type CollideForce<N> = Force & {
    radius(radius: number | ((node: N) => number)): CollideForce<N>;
  };

  export type CenterForce = Force & {
    strength(strength: number): CenterForce;
  };

  export type Simulation<N extends SimNodeDatum> = {
    alpha(): number;
    alpha(value: number): Simulation<N>;
    alphaMin(value: number): Simulation<N>;
    velocityDecay(value: number): Simulation<N>;
    nodes(): N[];
    nodes(nodes: N[]): Simulation<N>;
    force(name: string, force: Force | null): Simulation<N>;
    tick(iterations?: number): Simulation<N>;
    stop(): Simulation<N>;
  };

  export function forceSimulation<N extends SimNodeDatum>(
    nodes?: N[],
    numDimensions?: number,
  ): Simulation<N>;
  export function forceLink<N, L extends SimLinkDatum<N>>(
    links?: L[],
  ): LinkForce<N, L>;
  export function forceManyBody(): ManyBodyForce;
  export function forceCenter(x?: number, y?: number, z?: number): CenterForce;
  export function forceCollide<N>(
    radius?: number | ((node: N) => number),
  ): CollideForce<N>;
}
