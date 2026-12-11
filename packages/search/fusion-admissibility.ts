import type { Settings } from "@renkonos/core";

/**
 * Whether a weighted-RRF auxiliary branch is *capable* of affecting the fused
 * ranking at a given configuration — independent of how good its candidates
 * are.
 *
 * Weighted RRF conflates two things: how much a branch is trusted, and whether
 * its candidates can rank at all. A branch weighted far below the vector branch
 * has a score ceiling under the vector branch's floor, so a chunk *only* that
 * branch found can never displace a vector hit no matter how relevant it is.
 * The branch then contributes nothing but tie-break noise, and its eval arm
 * looks broken when the real cause is the weighting (#138 tuned the weights
 * down to stop the auxiliaries demoting vector hits; far enough down that they
 * stopped contributing at all).
 *
 * These are closed-form bounds on that, so a run can report its own fusion
 * capability rather than leaving it to be inferred from suspiciously identical
 * arm metrics.
 */

export type AuxiliaryBranch = "lexical" | "graph";

/** Highest RRF term an auxiliary branch can contribute (its rank-1 candidate). */
export const branchCeiling = (weight: number, rrfK: number): number =>
  weight / (rrfK + 1);

/** RRF term the vector branch contributes at `rank`. */
export const vectorScoreAtRank = (
  vectorWeight: number,
  rrfK: number,
  rank: number,
): number => vectorWeight / (rrfK + rank);

/**
 * Smallest auxiliary weight whose top-ranked candidate outscores the vector
 * branch at `displaceRank` — i.e. the weight at which a branch-only discovery
 * can first enter the ranking above that position.
 */
export const minAdmissibleWeight = (
  vectorWeight: number,
  rrfK: number,
  displaceRank: number,
): number => (vectorWeight * (rrfK + 1)) / (rrfK + displaceRank);

export type BranchAdmissibility = {
  branch: AuxiliaryBranch;
  weight: number;
  /** Best score this branch can contribute. */
  ceiling: number;
  /** Score this branch must beat to displace a vector hit at `displaceRank`. */
  vectorFloor: number;
  /**
   * False when a chunk found only by this branch cannot reach `displaceRank`,
   * making the branch inert at this configuration.
   */
  admissible: boolean;
  /** Weight this branch would need to become admissible. */
  minAdmissibleWeight: number;
  displaceRank: number;
};

/**
 * Assess both auxiliary branches against the rank they must displace to affect
 * results. Pass the caller's `limit` to ask "can this branch change the
 * returned top-k", or `candidateLimit` for the weaker "can it rank above the
 * vector branch's worst candidate".
 */
export function assessFusionAdmissibility(
  fusion: Settings["fusion"],
  displaceRank: number,
): BranchAdmissibility[] {
  const { rrfK, vectorWeight, lexicalWeight, graphWeight } = fusion;
  const vectorFloor = vectorScoreAtRank(vectorWeight, rrfK, displaceRank);
  const minWeight = minAdmissibleWeight(vectorWeight, rrfK, displaceRank);

  const assess = (
    branch: AuxiliaryBranch,
    weight: number,
  ): BranchAdmissibility => ({
    branch,
    weight,
    ceiling: branchCeiling(weight, rrfK),
    vectorFloor,
    admissible: branchCeiling(weight, rrfK) > vectorFloor,
    minAdmissibleWeight: minWeight,
    displaceRank,
  });

  return [assess("lexical", lexicalWeight), assess("graph", graphWeight)];
}

/** Human-readable warning for each inert branch, for eval run notes. */
export const inertBranchNotes = (
  assessments: readonly BranchAdmissibility[],
): string[] =>
  assessments
    .filter((a) => !a.admissible)
    .map(
      (a) =>
        `fusion: '${a.branch}' branch is INERT at weight ${a.weight} — its best ` +
        `score (${a.ceiling.toExponential(3)}) cannot displace a vector hit at rank ` +
        `${a.displaceRank} (${a.vectorFloor.toExponential(3)}). A chunk found only by ` +
        `'${a.branch}' cannot reach the top ${a.displaceRank}, so it cannot affect ` +
        `metrics cut at that rank; weight must exceed ${a.minAdmissibleWeight.toFixed(4)}. ` +
        "Arm metrics for this branch do not reflect its contribution to hybrid.",
    );
