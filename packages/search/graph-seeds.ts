import type { Entity } from "@renkonos/core";
import type { EntitySimilar } from "@renkonos/storage";

/** Cosine-distance ceiling for semantic entity seeds (0 = identical, 1 = orthogonal). */
export const GRAPH_SEMANTIC_MAX_DISTANCE = 0.35;

export type GraphSeedUnion = {
  seeds: Entity[];
  scores: Map<string, number>;
};

/**
 * Merges lexical (LIKE) and embedding-similarity entity seeds for graph
 * expansion. LIKE hits are kept first (exact token overlap); semantic
 * neighbors fill remaining slots up to `limit`. Duplicate ids collapse
 * with the higher seed score.
 */
export function unionGraphSeeds(
  likeSeeds: Entity[],
  semanticSeeds: EntitySimilar[],
  limit: number,
): GraphSeedUnion {
  const scores = new Map<string, number>();
  const seeds: Entity[] = [];
  const seen = new Set<string>();

  const add = (entity: Entity, score: number) => {
    if (seen.has(entity.id)) {
      const prev = scores.get(entity.id) ?? 0;
      if (score > prev) scores.set(entity.id, score);
      return;
    }
    if (seeds.length >= limit) return;
    seen.add(entity.id);
    seeds.push(entity);
    scores.set(entity.id, score);
  };

  for (const entity of likeSeeds) add(entity, 1);
  for (const hit of semanticSeeds) {
    add(hit, Math.max(0, 1 - hit.distance));
  }

  return { seeds, scores };
}
