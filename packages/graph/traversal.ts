import { okAsync, type ResultAsync } from "@onrails/result";
import {
  isRelationValidAt,
  RELATION_WEIGHT,
  type Relation,
} from "@renkonos/core";

/**
 * How a walk loads the relations touching a frontier. Injected so each
 * caller supplies its own scoped fetch (search passes its repo's
 * `findForEntities`) without this module importing storage.
 */
export type RelationFetch = (
  entityIds: string[],
) => ResultAsync<Relation[], Error>;

export type WalkOptions = {
  /** Hop budget; the walk stops after this many propagation rounds. */
  hops: number;
  /**
   * Only propagate through relations valid at this instant (full ADR
   * rule via {@link isRelationValidAt}). Absent → every relation passes.
   */
  asOf?: Date;
  /** Per-hop score decay factor. */
  hopDecay: number;
  /**
   * Max entities expanded per hop (top by score; see {@link topByScore}).
   * Absent → every improved entity is expanded.
   */
  frontierLimit?: number;
};

/**
 * The `limit` ids with the highest `scores`, highest first — the per-hop
 * frontier cap that bounds a walk's fan-out. Absent `limit`, or `ids`
 * already within it, returns `ids` untouched.
 */
export const topByScore = (
  ids: readonly string[],
  scores: ReadonlyMap<string, number>,
  limit?: number,
): string[] =>
  limit === undefined || ids.length <= limit
    ? [...ids]
    : [...ids]
        .sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0))
        .slice(0, limit);

/**
 * Propagate frontier scores across one hop of relations. A neighbor's
 * new score is the source score scaled by the normalized edge weight
 * (baseline 1 → ×1, cap 5 → ×5, floor 0.1 → ×0.1), the edge's confidence
 * (0..1 — a shaky extraction contributes less than a corroborated one),
 * and the per-hop decay; max-wins. Mutates `scores`; returns the entities
 * whose score improved — the next frontier.
 */
export function nextFrontier(
  relations: Relation[],
  frontier: string[],
  scores: Map<string, number>,
  hopDecay: number,
): string[] {
  const frontierSet = new Set(frontier);
  const improved = new Set<string>();
  for (const relation of relations) {
    const propagate = (sourceId: string, neighborId: string) => {
      const sourceScore = scores.get(sourceId);
      if (sourceScore === undefined) return;
      const edgeFactor = relation.weight / RELATION_WEIGHT.BASELINE;
      const candidate =
        sourceScore * edgeFactor * relation.confidence * hopDecay;
      if (candidate > (scores.get(neighborId) ?? 0)) {
        scores.set(neighborId, candidate);
        improved.add(neighborId);
      }
    };
    if (frontierSet.has(relation.fromId)) {
      propagate(relation.fromId, relation.toId);
    }
    if (frontierSet.has(relation.toId)) {
      propagate(relation.toId, relation.fromId);
    }
  }
  return [...improved];
}

/**
 * Weighted BFS over the relation graph — the one owner of score-propagating
 * traversal. Each round pulls every relation off the frontier via `fetch`,
 * filters by valid-time, propagates scores (max-wins, weight-scaled,
 * hop-decayed), then recurses on the entities whose score improved —
 * capped to the top `options.frontierLimit` by score so a hub can't fan
 * the next hop out to the whole graph.
 * `scores` seeds the walk and accumulates the result: entity id → strongest
 * path score.
 */
export const walkRelationScores = (
  frontier: string[],
  scores: Map<string, number>,
  fetch: RelationFetch,
  options: WalkOptions,
): ResultAsync<Map<string, number>, Error> =>
  options.hops === 0 || frontier.length === 0
    ? okAsync(scores)
    : fetch(frontier).andThen((relations) => {
        const valid = relations.filter((r) =>
          isRelationValidAt(r, options.asOf),
        );
        const next = topByScore(
          nextFrontier(valid, frontier, scores, options.hopDecay),
          scores,
          options.frontierLimit,
        );
        return walkRelationScores(next, scores, fetch, {
          ...options,
          hops: options.hops - 1,
        });
      });
