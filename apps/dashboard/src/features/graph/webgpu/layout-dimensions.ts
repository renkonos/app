/**
 * Flat ↔ free-Z helpers for the force worker. Coplanar seeds (all z≈0)
 * trap 3D many-body in the XY plane — Z force between coplanar points
 * is zero — so leaving 2.5D must nudge Z before the sim starts.
 */

export const COPLANAR_Z_EPS = 1e-3;
/** World-unit peak-to-peak spread for the unflatten kick. */
export const UNFLATTEN_SPREAD = 48;

type ZNode = { z?: number };

export const isCoplanarOnZ = (nodes: readonly ZNode[]): boolean => {
  let maxAbs = 0;
  for (const n of nodes) {
    maxAbs = Math.max(maxAbs, Math.abs(n.z ?? 0));
  }
  return maxAbs < COPLANAR_Z_EPS;
};

export const pinFlatZ = (nodes: ZNode[]): void => {
  for (const n of nodes) {
    n.z = 0;
  }
};

/**
 * If the cloud is stuck on z≈0, scatter a small Z kick so free-Z force
 * can leave the plane. Returns whether a kick was applied.
 */
export const unflattenIfCoplanar = (
  nodes: ZNode[],
  random: () => number = Math.random,
): boolean => {
  if (!isCoplanarOnZ(nodes)) return false;
  for (const n of nodes) {
    n.z = (random() - 0.5) * UNFLATTEN_SPREAD;
  }
  return true;
};
