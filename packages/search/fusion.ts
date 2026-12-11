import { V as Collections } from "@authaz/vorpal-ts/fn";
import { pipe } from "@onrails/result";
import type { Settings } from "@renkonos/core";

/**
 * Weighted Reciprocal Rank Fusion over the vector, lexical, and graph
 * branches, as a pure function of the branch candidates and the fusion
 * config.
 *
 * Kept free of I/O deliberately: fusion is the part of retrieval most often
 * retuned, and re-running ingest + embedding + extraction to test a weight
 * change costs a full GPU pass. With fusion pure, an archived run's branch
 * candidates can be re-fused and re-scored offline in milliseconds
 * (`eval:hotpot:sweep`), and every weighting can be unit-tested without a
 * database.
 */

export type VectorSearchCandidate = {
  chunkId: string;
  distance: number;
};

export type LexicalSearchCandidate = {
  chunkId: string;
  score: number;
};

export type GraphSearchCandidate = {
  chunkId: string;
  graphScore: number;
};

/** The three branches' candidates, each already ranked best-first. */
export type BranchCandidates = {
  vector: readonly VectorSearchCandidate[];
  lexical: readonly LexicalSearchCandidate[];
  graph: readonly GraphSearchCandidate[];
};

export type FusionConfig = Settings["fusion"];

export type FusedSearchResult = {
  chunkId: string;
  distance: number;
  hybridScore: number;
  lexicalScore?: number;
  graphScore?: number;
};

type FusedSearchAccumulator = {
  chunkId: string;
  distance?: number;
  lexicalScore?: number;
  graphScore?: number;
  hybridScore: number;
  /** Distinct retrieval branches this chunk appeared in (for resonance). */
  branches: number;
};

type RrfContribution = {
  chunkId: string;
  score: number;
  distance?: number;
  lexicalScore?: number;
  graphScore?: number;
};

/**
 * Resonance multipliers: a chunk surfaced by independent retrieval
 * branches is more trustworthy than one strong in a single branch, so
 * its fused score is boosted by how many branches agree. Only applied
 * when the graph branch participates; a no-entity-match query keeps the
 * flat two-branch RRF behavior.
 */
const RESONANCE_MULTIPLIER: Record<number, number> = { 2: 1.3, 3: 1.5 };

const normalizeFusedResult = (
  result: FusedSearchAccumulator,
  applyResonance: boolean,
): FusedSearchResult => ({
  chunkId: result.chunkId,
  distance: result.distance ?? Number.POSITIVE_INFINITY,
  hybridScore: applyResonance
    ? result.hybridScore * (RESONANCE_MULTIPLIER[result.branches] ?? 1)
    : result.hybridScore,
  lexicalScore: result.lexicalScore,
  graphScore: result.graphScore,
});

function compareFusedResults(
  a: FusedSearchResult,
  b: FusedSearchResult,
): number {
  if (b.hybridScore !== a.hybridScore) return b.hybridScore - a.hybridScore;
  if (a.distance !== b.distance) return a.distance - b.distance;
  return a.chunkId.localeCompare(b.chunkId);
}

/**
 * Builds the per-branch RRF contribution terms, one per candidate, keyed
 * by chunk id. Weighted RRF: vector is the high-precision branch, so it
 * carries far more weight than the noisier lexical/graph auxiliaries —
 * equal weighting would let two weak branches stack RRF mass and demote
 * a vector-only relevant doc (#138). Weights and K are configurable (see
 * settings.fusion).
 */
function buildContributions(
  branches: BranchCandidates,
  config: FusionConfig,
): RrfContribution[] {
  const rrf = (rank: number) => 1 / (config.rrfK + rank);
  return [
    ...branches.vector.map((result, index) => ({
      chunkId: result.chunkId,
      score: config.vectorWeight * rrf(index + 1),
      distance: result.distance,
    })),
    ...branches.lexical.map((result, index) => ({
      chunkId: result.chunkId,
      score: config.lexicalWeight * rrf(index + 1),
      lexicalScore: result.score,
    })),
    ...branches.graph.map((result, index) => ({
      chunkId: result.chunkId,
      score: config.graphWeight * rrf(index + 1),
      graphScore: result.graphScore,
    })),
  ];
}

/**
 * Fuse the three branches into one ranking. Each candidate contributes a
 * Reciprocal-Rank-Fusion term keyed by chunk; a single keyed fold replaces
 * per-branch mutable accumulator loops. The graph branch only participates
 * in resonance when entity expansion found chunks; when it's empty,
 * resonance is off and this stays the original two-branch RRF.
 */
export function fuseBranches(
  branches: BranchCandidates,
  config: FusionConfig,
): FusedSearchResult[] {
  const contributions = buildContributions(branches, config);

  const fused = Collections.aggregateBy(
    (c: RrfContribution) => c.chunkId,
    (): FusedSearchAccumulator => ({
      chunkId: "",
      hybridScore: 0,
      branches: 0,
    }),
    (acc: FusedSearchAccumulator, c: RrfContribution) => ({
      chunkId: c.chunkId,
      hybridScore: acc.hybridScore + c.score,
      branches: acc.branches + 1,
      distance: c.distance ?? acc.distance,
      lexicalScore: c.lexicalScore ?? acc.lexicalScore,
      graphScore: c.graphScore ?? acc.graphScore,
    }),
    contributions,
  );

  const applyResonance = branches.graph.length > 0 && config.graphResonance;
  return pipe(
    [...fused.values()],
    Collections.map((r: FusedSearchAccumulator) =>
      normalizeFusedResult(r, applyResonance),
    ),
    Collections.sort(compareFusedResults),
  );
}
