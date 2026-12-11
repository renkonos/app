import type { EntityChunkLink } from "@renkonos/storage";
import type { GraphSearchCandidate } from "./fusion";

/**
 * Ranks graph-expanded chunks by how much entity evidence points at them.
 *
 * The previous rule — a chunk scores the *maximum* score of any entity it
 * links to — destroyed the only signal the graph branch has that the vector
 * branch does not: agreement between several independently-seeded entities on
 * one chunk. A bridging chunk touching both hops of a multi-hop question
 * scored identically to a chunk touching one hub entity, and because walk
 * scores are themselves near-quantized (seed × edge confidence × hop decay,
 * with confidence effectively {1, 0.7}), whole ranks collapsed into a handful
 * of tiers broken by `chunkId` alphabetical order. A 50-question HotPotQA run
 * produced six distinct scores in total, with tiers of 50+ chunks; gold that
 * only the graph branch found landed at ranks 25 and 71 by accident of id.
 * Fusion sees rank alone, so the branch fed RRF an alphabetized bucket.
 *
 * Two changes, both computable from `links` without extra queries:
 *
 * - **Noisy-OR over evidence** — every linked entity raises the chunk's
 *   score with diminishing returns, so more supporting entities strictly
 *   outrank fewer at the same strength, and the score stays in [0, 1).
 * - **Hub damping** — an entity linked to many chunks in this expansion
 *   discriminates between them poorly, so its evidence is attenuated by its
 *   degree. Without it, one over-connected entity ("United States") re-creates
 *   the flat tier it used to create.
 */

/**
 * Cap on graph candidates handed to fusion. Weighted RRF gives rank-20 a term
 * ~2% of rank-1's, so deeper candidates cannot reach the metric horizon; they
 * only dilute the branch and inflate the trace archive.
 */
export const GRAPH_CANDIDATE_LIMIT = 20;

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/**
 * Degree damping: 1 for an entity pointing at a single chunk, decaying
 * logarithmically so a hub's evidence is weak but never zero.
 */
export const hubDamping = (degree: number): number =>
  1 / (1 + Math.log(Math.max(1, degree)));

/**
 * Noisy-OR combination: `1 - Π(1 - eᵢ)`. Monotonic in both the strength and
 * the count of evidences, saturating rather than summing past 1.
 */
export const combineEvidence = (evidences: readonly number[]): number =>
  1 - evidences.reduce((residual, e) => residual * (1 - clamp01(e)), 1);

type ChunkEvidence = Map<string, number[]>;

/**
 * Collapse entity→chunk evidence links into ranked chunk candidates. Each
 * chunk's score combines every linked entity's expansion score, damped by
 * that entity's degree across this expansion.
 */
export function rankChunksByEntityEvidence(
  links: readonly EntityChunkLink[],
  entityScores: ReadonlyMap<string, number>,
  limit: number,
): GraphSearchCandidate[] {
  const degrees = entityChunkCounts(links);
  const evidence: ChunkEvidence = new Map();

  for (const { chunkId, entityId } of links) {
    const score = entityScores.get(entityId);
    if (score === undefined) continue;
    const damped = score * hubDamping(degrees.get(entityId) ?? 1);
    const collected = evidence.get(chunkId);
    if (collected) collected.push(damped);
    else evidence.set(chunkId, [damped]);
  }

  return [...evidence.entries()]
    .map(([chunkId, evidences]) => ({
      chunkId,
      // Sorted before folding so the score does not depend on the order the
      // repository happened to return links in.
      graphScore: combineEvidence([...evidences].sort((a, b) => b - a)),
    }))
    .sort(
      (a, b) =>
        b.graphScore - a.graphScore || a.chunkId.localeCompare(b.chunkId),
    )
    .slice(0, limit);
}

/** Distinct chunks each entity links to, within this expansion. */
function entityChunkCounts(
  links: readonly EntityChunkLink[],
): Map<string, number> {
  const chunksByEntity = new Map<string, Set<string>>();
  for (const { entityId, chunkId } of links) {
    const chunks = chunksByEntity.get(entityId);
    if (chunks) chunks.add(chunkId);
    else chunksByEntity.set(entityId, new Set([chunkId]));
  }
  return new Map(
    [...chunksByEntity].map(([entityId, chunks]) => [entityId, chunks.size]),
  );
}
