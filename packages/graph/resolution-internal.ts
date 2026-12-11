import { V as Collections } from "@authaz/vorpal-ts/fn";
import { match } from "@onrails/pattern";
import { pipe } from "@onrails/result";
import { type Entity, logger } from "@renkonos/core";
import type { NeighborLink } from "@renkonos/storage";
import type { SplinkPair } from "./resolution-sidecar-client";

export interface MergeSuggestion {
  source: Entity;
  target: Entity;
  confidence: number;
  reason: string;
}

export type SuggestMergesOptions = {
  /** Cap the number of suggestions returned. Default 50. */
  limit?: number;
  /** Drop suggestions with confidence below this. Default 0.6. */
  minConfidence?: number;
};

type KeyIndexEntry = {
  key: string;
  entity: Entity;
  origin: MatchOrigin;
};

type KeyIndexValue = {
  entity: Entity;
  origin: MatchOrigin;
};

type MatchOrigin = "name" | "alias";

type PickTargetResult = {
  target: Entity;
  source: Entity;
};

type ScorePairInput = {
  origin: MatchOrigin;
};

type ScorePairResult = {
  confidence: number;
  reason: string;
};

type KeyIndex = Map<string, KeyIndexValue[]>;

const hasKey = (row: KeyIndexEntry): boolean => row.key.length > 0;

function keyIndexEntries(entity: Entity): KeyIndexEntry[] {
  const aliasEntries = Collections.map(
    (alias: string): KeyIndexEntry => ({
      key: normalizeName(alias),
      entity,
      origin: "alias",
    }),
    entity.aliases ?? [],
  );

  return [
    { key: normalizeName(entity.name), entity, origin: "name" },
    ...aliasEntries,
  ];
}

const keyIndexValues = (values: KeyIndexEntry[]): KeyIndexValue[] =>
  Collections.map(
    (value: KeyIndexEntry): KeyIndexValue => ({
      entity: value.entity,
      origin: value.origin,
    }),
    values,
  );

/**
 * Lower-cases, strips diacritics, removes punctuation/whitespace, and trims
 * common URL/domain decoration ("anthropic.com" → "anthropic"). Used as a
 * grouping key so trivially-different surface forms collapse to one bucket.
 */
export function normalizeName(raw: string): string {
  const lower = raw
    .toLowerCase()
    .normalize("NFKD")
    // strip combining marks (accents)
    .replace(/[̀-ͯ]/g, "")
    .trim();
  // strip leading "the " / "a " articles
  const noArticle = lower.replace(/^(the|a|an)\s+/, "");
  // strip TLDs from a single trailing token like "anthropic.com" or "x.ai"
  const noTld = noArticle.replace(
    /\.(com|net|org|io|ai|co|app|dev|me|gg|tech|cloud)$/,
    "",
  );
  // remove punctuation and spaces
  return noTld.replace(/[\s\-_.,/'":!?()&]+/g, "");
}

/**
 * Picks the "target" (the entity to keep) when two are flagged as a likely
 * merge pair. Heuristic: prefer the one with more aliases (better-known),
 * then the older createdAt, then the lexicographically smaller id for
 * determinism.
 */
function pickTarget(a: Entity, b: Entity): PickTargetResult {
  const aAliases = a.aliases?.length ?? 0;
  const bAliases = b.aliases?.length ?? 0;
  if (aAliases !== bAliases) {
    return aAliases > bAliases
      ? { target: a, source: b }
      : { target: b, source: a };
  }
  const aTime = a.createdAt ? new Date(a.createdAt).getTime() : Infinity;
  const bTime = b.createdAt ? new Date(b.createdAt).getTime() : Infinity;
  if (aTime !== bTime) {
    return aTime < bTime ? { target: a, source: b } : { target: b, source: a };
  }
  return a.id < b.id ? { target: a, source: b } : { target: b, source: a };
}

/**
 * Build (key → [entity, source]) tuples where each entity contributes its
 * normalized name and each normalized alias as candidate keys.
 */
export function buildKeyIndex(entities: Entity[]): KeyIndex {
  const indexedRows = Collections.flatMap(keyIndexEntries, entities);
  const rows = Collections.filter(hasKey, indexedRows);
  const grouped = Collections.groupByMap((row: KeyIndexEntry) => row.key, rows);

  return new Map(
    Collections.map(
      ([key, values]: [string, KeyIndexEntry[]]) =>
        [key, keyIndexValues(values)] as const,
      Array.from(grouped.entries()),
    ),
  );
}

/**
 * Score a candidate pair based on how their key matched. Higher = stronger.
 *
 * - 0.95 — alias-to-name match (one of them lists the other's name as an alias)
 * - 0.90 — normalized-name equality (same key, both come from the `name` field)
 * - 0.80 — alias-to-alias (both list the same alias)
 */
const scorePair = (a: ScorePairInput, b: ScorePairInput): ScorePairResult =>
  match([a.origin, b.origin] as const)
    .with(["name", "name"], () => ({
      confidence: 0.9,
      reason: "Normalized names match",
    }))
    .with(["alias", "alias"], () => ({
      confidence: 0.8,
      reason: "Shared alias",
    }))
    .otherwise(() => ({
      confidence: 0.95,
      reason: "One entity's name appears as the other's alias",
    }));

/**
 * Map cosine distance (0 = identical, 1 = orthogonal) to a [0, 1]
 * confidence value. The clamped linear blend yields ~0.95 at distance=0,
 * ~0.82 at distance=0.10, and floors at 0.55 from distance=0.30 onward.
 * Calibrate against the real embedder if false-positive merge suggestions
 * become a problem.
 */
function distanceToConfidence(distance: number): number {
  // Clamp + linear blend: 0.95 at distance=0 → 0.55 floor at distance=0.30.
  const clamped = Math.max(0, Math.min(0.3, distance));
  return Math.max(0.55, 0.95 - 1.33 * clamped);
}

/**
 * Cap on cluster size before the O(k²) `combinations` expansion. A degenerate
 * key (hundreds of entities normalizing to a blank-ish/"Unknown" name, or a
 * shared generic alias) would otherwise blow up into k²/2 suggestions. Beyond
 * this, the cluster is almost certainly a normalization artifact rather than a
 * real merge candidate, so it is dropped and logged.
 */
const MAX_CLUSTER_SIZE = 50;

/**
 * Computes pairwise merge suggestions from a flat key-index. Pairs are
 * deduplicated by (source.id, target.id) and the highest-confidence reason
 * wins when the same pair is reachable via multiple keys.
 */
export function suggestionsFromIndex(index: KeyIndex): MergeSuggestion[] {
  // Every within-cluster pair (i<j), scored, then deduped by (source, target)
  // keeping the highest confidence — the same pair is reachable via multiple
  // keys/clusters. Oversized clusters are skipped to bound the quadratic blowup.
  const scored: MergeSuggestion[] = pipe(
    [...index.entries()],
    Collections.flatMap(([key, cluster]: [string, KeyIndexValue[]]) => {
      if (cluster.length < 2) return [];
      if (cluster.length > MAX_CLUSTER_SIZE) {
        logger.warn(
          { key, clusterSize: cluster.length, max: MAX_CLUSTER_SIZE },
          "resolution: skipping oversized merge-suggestion cluster",
        );
        return [];
      }
      return Collections.combinations(2, cluster);
    }),
    Collections.flatMap(([aRow, bRow]: KeyIndexValue[]) => {
      if (!aRow || !bRow || aRow.entity.id === bRow.entity.id) return [];
      const { target, source } = pickTarget(aRow.entity, bRow.entity);
      const { confidence, reason } = scorePair(aRow, bRow);
      return [{ source, target, confidence, reason }];
    }),
  );
  return pipe(bestByPair(scored), Collections.sortByDesc(confidenceOf));
}

/** Dedupe suggestions by (source, target), keeping the highest confidence. */
function bestByPair(suggestions: MergeSuggestion[]): MergeSuggestion[] {
  const byPair = Collections.aggregateBy(
    (s: MergeSuggestion) => `${s.source.id}::${s.target.id}`,
    (): MergeSuggestion | null => null,
    (acc: MergeSuggestion | null, s: MergeSuggestion) =>
      !acc || acc.confidence < s.confidence ? s : acc,
    suggestions,
  );
  return [...byPair.values()].filter((s): s is MergeSuggestion => s !== null);
}

const confidenceOf = (suggestion: MergeSuggestion): number =>
  suggestion.confidence;

type SimilarPair = { aId: string; bId: string; distance: number };

type MergeSuggestionsOptions = {
  limit: number;
  minConfidence: number;
};

const splinkReason = (pair: SplinkPair): string => {
  const p = `Splink F-S (p=${pair.matchProbability.toFixed(3)})`;
  return pair.explanation ? `${p}: ${pair.explanation}` : p;
};

/**
 * Undirected 1-hop neighbor sets, keyed by entity id. Entities with no edges
 * are absent rather than mapped to an empty set — see {@link neighborBoost}
 * for why that distinction is deliberately invisible to scoring.
 */
export type NeighborIndex = Map<string, Set<string>>;

/** Builds a {@link NeighborIndex} from flat (entity, neighbor) links. */
export function buildNeighborIndex(links: NeighborLink[]): NeighborIndex {
  const index: NeighborIndex = new Map();
  for (const { entityId, neighborId } of links) {
    const existing = index.get(entityId);
    if (existing) existing.add(neighborId);
    else index.set(entityId, new Set([neighborId]));
  }
  return index;
}

/**
 * How much of the remaining headroom to 1.0 a perfect neighbor overlap can
 * claim. At 0.5, a 0.80 pair with Jaccard 1.0 reaches 0.90 — enough to
 * reorder against a weaker signal, never enough to manufacture certainty.
 */
const NEIGHBOR_BOOST_WEIGHT = 0.5;

type NeighborOverlap = { shared: number; jaccard: number };

/**
 * Jaccard over the two neighbor sets, with each entity removed from the
 * other's set: a direct a→b edge says they are related, which is evidence
 * *against* them being the same node, so it must not inflate the overlap.
 */
function neighborOverlap(
  a: string,
  b: string,
  index: NeighborIndex,
): NeighborOverlap {
  const aNeighbors = withoutPair(index.get(a), a, b);
  const bNeighbors = withoutPair(index.get(b), a, b);
  if (aNeighbors.size === 0 || bNeighbors.size === 0) {
    return { shared: 0, jaccard: 0 };
  }
  const shared = [...aNeighbors].filter((id) => bNeighbors.has(id)).length;
  const union = aNeighbors.size + bNeighbors.size - shared;
  return { shared, jaccard: union === 0 ? 0 : shared / union };
}

const withoutPair = (
  neighbors: Set<string> | undefined,
  a: string,
  b: string,
): Set<string> => {
  const rest = new Set(neighbors ?? []);
  rest.delete(a);
  rest.delete(b);
  return rest;
};

/**
 * Topological tie-breaker: two entities that keep the same company are more
 * likely to be one entity than their names alone suggest. Strictly additive —
 * a pair with no shared neighbors is returned untouched, because a freshly
 * extracted entity has no edges yet and must not be penalised for it.
 */
export function neighborBoost(
  suggestion: MergeSuggestion,
  index: NeighborIndex,
): MergeSuggestion {
  const { shared, jaccard } = neighborOverlap(
    suggestion.source.id,
    suggestion.target.id,
    index,
  );
  if (shared === 0) return suggestion;
  const headroom = 1 - suggestion.confidence;
  const boosted =
    suggestion.confidence + headroom * NEIGHBOR_BOOST_WEIGHT * jaccard;
  const plural = shared === 1 ? "neighbor" : "neighbors";
  return {
    ...suggestion,
    confidence: boosted,
    reason: `${suggestion.reason} + ${shared} shared ${plural} (Jaccard ${jaccard.toFixed(2)})`,
  };
}

/**
 * Every pair any source proposes, deduped but not yet thresholded — the
 * neighbor boost runs between this and {@link rankSuggestions} so a pair it
 * lifts over `minConfidence` still survives the filter.
 */
export const mergeCandidates = (
  entities: Entity[],
  pairs: SimilarPair[],
  splinkPairs: SplinkPair[] = [],
): MergeSuggestion[] => {
  const byId = Collections.keyBy((e: Entity) => e.id, entities);
  const semantic: MergeSuggestion[] = Collections.flatMap((p: SimilarPair) => {
    const a = byId[p.aId];
    const b = byId[p.bId];
    if (!a || !b) return [];
    const { source, target } = pickTarget(a, b);
    return [
      {
        source,
        target,
        confidence: distanceToConfidence(p.distance),
        reason: `Semantic similarity (cosine distance ${p.distance.toFixed(3)})`,
      },
    ];
  }, pairs);

  const splink: MergeSuggestion[] = Collections.flatMap((p: SplinkPair) => {
    const a = byId[p.aId];
    const b = byId[p.bId];
    if (!a || !b) return [];
    const { source, target } = pickTarget(a, b);
    return [
      {
        source,
        target,
        confidence: p.matchProbability,
        reason: splinkReason(p),
      },
    ];
  }, splinkPairs);

  // Key-index suggestions first so they win ties against semantic/Splink pairs;
  // `bestByPair` then keeps the highest-confidence copy of any pair reachable
  // from more than one source.
  return bestByPair([
    ...suggestionsFromIndex(buildKeyIndex(entities)),
    ...semantic,
    ...splink,
  ]);
};

/** Threshold, order and cap a candidate set. */
export const rankSuggestions = (
  candidates: MergeSuggestion[],
  opts: MergeSuggestionsOptions,
): MergeSuggestion[] =>
  pipe(
    candidates,
    Collections.filter((s) => s.confidence >= opts.minConfidence),
    Collections.sortByDesc(confidenceOf),
    Collections.take(opts.limit),
  );

export const mergeSuggestions = (
  entities: Entity[],
  pairs: SimilarPair[],
  opts: MergeSuggestionsOptions,
  splinkPairs: SplinkPair[] = [],
): MergeSuggestion[] =>
  rankSuggestions(mergeCandidates(entities, pairs, splinkPairs), opts);
