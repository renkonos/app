import { okAsync, type ResultAsync } from "@onrails/result";
import {
  isRelationValidAt,
  RELATION_WEIGHT,
  type Relation,
} from "@renkonos/core";
import { type RelationFetch, topByScore } from "./traversal";

/**
 * Personalized PageRank over the local relation graph — an alternative to
 * `traversal.ts`'s max-wins weighted BFS. BFS keeps only a node's single
 * best path-in, so a node reachable by several independent, decent paths
 * scores no higher than one reachable by a single strong path. PPR power-
 * iterates a restart distribution seeded at the query-matched entities
 * across the local subgraph instead, so mass accumulates through
 * corroborating paths and damps through hub nodes — the standard fix
 * industry multi-hop KG-RAG systems (HippoRAG) apply for exactly the
 * multi-hop shape RenkonOS benchmarks on HotPotQA.
 *
 * Opt-in via `settings.graphTraversal.mode`; default stays the BFS walk.
 */

export type PprOptions = {
  /** Hop budget for collecting the ego graph PPR runs over. */
  hops: number;
  /** Only include relations valid at this instant (see `isRelationValidAt`). */
  asOf?: Date;
  /** Restart/teleport probability back to the seed distribution each round. */
  restartProbability: number;
  /** Power-iteration round budget. */
  iterations: number;
  /** Stop early once the L1 delta between rounds drops below this. */
  tolerance: number;
  /** Max ego nodes expanded per hop; see {@link collectEgoGraph}. */
  frontierLimit?: number;
};

/** Normalized transition weight of an edge; matches `nextFrontier`'s BFS edge factor. */
const edgeStrength = (edge: Relation): number =>
  (edge.weight / RELATION_WEIGHT.BASELINE) * edge.confidence;

/**
 * Round-by-round frontier expansion identical in shape to
 * `traversal.ts#nextFrontier`'s walk, but collecting every relation touched
 * instead of propagating scores. The edge list this returns is the ego graph
 * `personalizedPageRank` runs over — bounding it to the same hop radius the
 * BFS mode uses keeps the two modes' fetch cost and reachability comparable,
 * so the algorithm is the only variable under test.
 *
 * `frontierLimit` caps how many newly reached nodes each hop expands — the
 * ones with the strongest incident edge win. Edges to the dropped nodes are
 * still collected (they carry PPR mass); the nodes just aren't walked from.
 */
export function collectEgoGraph(
  frontier: string[],
  fetch: RelationFetch,
  hops: number,
  asOf: Date | undefined,
  frontierLimit?: number,
): ResultAsync<Relation[], Error> {
  const seenEdges = new Map<string, Relation>();
  const visited = new Set(frontier);

  const round = (
    currentFrontier: string[],
    remainingHops: number,
  ): ResultAsync<Relation[], Error> =>
    remainingHops === 0 || currentFrontier.length === 0
      ? okAsync([...seenEdges.values()])
      : fetch(currentFrontier).andThen((relations) => {
          // Newly reached node → its strongest incident edge this hop.
          const reached = new Map<string, number>();
          const reach = (id: string, strength: number) => {
            if (visited.has(id)) return;
            reached.set(id, Math.max(reached.get(id) ?? 0, strength));
          };
          for (const relation of relations) {
            if (!isRelationValidAt(relation, asOf)) continue;
            seenEdges.set(relation.id, relation);
            reach(relation.toId, edgeStrength(relation));
            reach(relation.fromId, edgeStrength(relation));
          }
          for (const id of reached.keys()) visited.add(id);
          return round(
            topByScore([...reached.keys()], reached, frontierLimit),
            remainingHops - 1,
          );
        });

  return round(frontier, hops);
}

type Adjacency = Map<string, Array<{ neighbor: string; weight: number }>>;

/** Undirected weighted adjacency; scaling matches `nextFrontier`'s BFS edge factor. */
function buildAdjacency(edges: readonly Relation[]): Adjacency {
  const adjacency: Adjacency = new Map();
  const link = (from: string, to: string, weight: number) => {
    const neighbors = adjacency.get(from) ?? [];
    neighbors.push({ neighbor: to, weight });
    adjacency.set(from, neighbors);
  };
  for (const edge of edges) {
    const weight = edgeStrength(edge);
    link(edge.fromId, edge.toId, weight);
    link(edge.toId, edge.fromId, weight);
  }
  return adjacency;
}

/**
 * Each node's summed outgoing transition weight, for row-normalizing its
 * mass. Computed once per run — the adjacency is fixed across rounds.
 */
function outWeights(adjacency: Adjacency): Map<string, number> {
  const totals = new Map<string, number>();
  for (const [node, neighbors] of adjacency) {
    totals.set(
      node,
      neighbors.reduce((sum, n) => sum + n.weight, 0),
    );
  }
  return totals;
}

/**
 * Power-iterate a restart distribution seeded at `seedScores` across `edges`.
 * Pure and synchronous — unit-testable without a database, and re-runnable
 * offline the same way `fuseBranches` is (no I/O in the hot path).
 *
 * `p(v) ← (1 − α)·Σ_u [p(u)·w(u→v) / outWeight(u)] + α·restart(v)`, where
 * `α` is `restartProbability` and `restart` is `seedScores` normalized to
 * sum to 1. Runs for `options.iterations` rounds or until the L1 delta
 * between rounds drops below `options.tolerance`, whichever comes first.
 * An isolated seed (no edges) keeps its teleport-only mass.
 */
export function personalizedPageRank(
  seedScores: ReadonlyMap<string, number>,
  edges: readonly Relation[],
  options: Pick<PprOptions, "restartProbability" | "iterations" | "tolerance">,
): Map<string, number> {
  const seedMass = [...seedScores.values()].reduce((sum, s) => sum + s, 0);
  const restart = new Map<string, number>();
  if (seedMass > 0) {
    for (const [id, score] of seedScores) restart.set(id, score / seedMass);
  }

  const adjacency = buildAdjacency(edges);
  const totals = outWeights(adjacency);
  const nodes = new Set<string>(restart.keys());
  for (const [node, neighbors] of adjacency) {
    nodes.add(node);
    for (const { neighbor } of neighbors) nodes.add(neighbor);
  }

  let p = new Map<string, number>(restart);
  const { restartProbability: alpha, iterations, tolerance } = options;

  for (let round = 0; round < iterations; round++) {
    const next = new Map<string, number>();
    for (const node of nodes) {
      next.set(node, alpha * (restart.get(node) ?? 0));
    }
    // Dangling mass — sourced at a node with no outgoing edges (a graph leaf,
    // or a fully isolated seed) — has nowhere to propagate. Left alone it
    // simply vanishes each round, silently leaking probability mass out of
    // the system; the standard PageRank fix redistributes it through the
    // restart vector instead, same as any other teleport. Without this, an
    // isolated seed decays to `restartProbability × its score` rather than
    // keeping it, and total mass isn't conserved across rounds.
    let danglingMass = 0;
    for (const [source, mass] of p) {
      if (mass === 0) continue;
      const total = totals.get(source) ?? 0;
      if (total === 0) {
        danglingMass += mass;
        continue;
      }
      for (const { neighbor, weight } of adjacency.get(source) ?? []) {
        const contribution = (1 - alpha) * mass * (weight / total);
        next.set(neighbor, (next.get(neighbor) ?? 0) + contribution);
      }
    }
    if (danglingMass > 0) {
      for (const node of nodes) {
        const carried = (1 - alpha) * danglingMass * (restart.get(node) ?? 0);
        next.set(node, (next.get(node) ?? 0) + carried);
      }
    }

    let delta = 0;
    for (const node of nodes) {
      delta += Math.abs((next.get(node) ?? 0) - (p.get(node) ?? 0));
    }
    p = next;
    if (delta < tolerance) break;
  }

  return p;
}

/**
 * Drop-in replacement for `traversal.ts#walkRelationScores` with the same
 * signature and "mutates `scores` in place, returns it" contract: collects
 * the ego graph out to `options.hops`, then power-iterates PPR over it,
 * merging the converged scores back into `scores`.
 */
export const personalizedPageRankScores = (
  frontier: string[],
  scores: Map<string, number>,
  fetch: RelationFetch,
  options: PprOptions,
): ResultAsync<Map<string, number>, Error> =>
  frontier.length === 0
    ? okAsync(scores)
    : collectEgoGraph(
        frontier,
        fetch,
        options.hops,
        options.asOf,
        options.frontierLimit,
      ).map((edges) => {
        const ranked = personalizedPageRank(scores, edges, options);
        for (const [id, score] of ranked) scores.set(id, score);
        return scores;
      });
