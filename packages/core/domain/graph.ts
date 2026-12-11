import { z } from "zod";
import { metadataRecord } from "../lib/schema-kit";

export const EntityTypeSchema = z.enum([
  "Person",
  "Organization",
  "Project",
  "Concept",
  "Tool",
  "Location",
  "Unknown",
]);

/**
 * Curated candidate relation vocabulary for the zero-shot extraction sidecar
 * (GLiREL, #165). Relation `type` on {@link RelationSchema} is a free-form
 * string — the LLM extractor emits anything — but GLiREL needs a fixed set of
 * labels to score against per request. This is that set: broad, entity-type
 * agnostic verbs that cover the common graph edges. The sidecar emits only
 * these; the LLM path is unaffected. Extend as the eval harness justifies.
 */
export const RELATION_LABELS = [
  "works_at",
  "founded",
  "located_in",
  "lives_in",
  "part_of",
  "created",
  "uses",
  "member_of",
  "collaborates_with",
  "developed",
  "acquired",
  "parent_of",
  "related_to",
] as const;

export const EntitySchema = z.object({
  id: z.uuid(),
  workspaceId: z.string(),
  name: z.string(),
  type: EntityTypeSchema.default("Unknown"),
  aliases: z.array(z.string()).default([]),
  metadata: metadataRecord(),
  createdAt: z.date().optional(),
  updatedAt: z.date().optional(),
});

/**
 * Feedback-learned edge weight (Hebbian plasticity). `BASELINE` is the
 * default for freshly-extracted relations; `graph_feedback` bumps toward
 * `MAX` (useful) or `MIN` (not useful) by `STEP`, and a periodic decay
 * pulls weights back toward baseline so stale reinforcement fades. The
 * floor keeps an edge alive (never 0 → never dominates the inverse), the
 * cap stops any one edge from swamping ranking.
 */
export const RELATION_WEIGHT = {
  BASELINE: 1,
  MIN: 0.1,
  MAX: 5,
  /** Additive adjustment per feedback event. */
  STEP: 0.5,
  /** Fraction of the baseline gap closed per decay pass. */
  DECAY: 0.1,
} as const;

export const clampRelationWeight = (weight: number): number =>
  Math.min(RELATION_WEIGHT.MAX, Math.max(RELATION_WEIGHT.MIN, weight));

/**
 * Predicates that admit exactly one live object per subject: asserting a new
 * one means the previous one stopped being true. Anything absent from this
 * list is treated as multi-valued — a person can `know` many people and a
 * document can `mention` many things, and closing those on re-assertion would
 * destroy the graph. Deliberately a small curated list with a conservative
 * default rather than an inference: guessing wrong here silently deletes
 * facts. Extend it as the temporal eval (#255) justifies.
 */
export const SINGLE_VALUED_RELATION_TYPES = new Set<string>([
  "lives_in",
  "located_in",
  "works_at",
  "reports_to",
  "member_of",
  "employed_by",
  "married_to",
  "owns",
  "ceo_of",
]);

/** See {@link SINGLE_VALUED_RELATION_TYPES}; types are normalized lowercase. */
export const isSingleValuedRelationType = (type: string): boolean =>
  SINGLE_VALUED_RELATION_TYPES.has(type);

/**
 * A relation is currently valid when we still believe it (`invalidatedAt`
 * unset) and its `validTo` is unset or still in the future at `at`.
 * `validTo <= at` marks a *former* fact — kept and badged. `invalidatedAt`
 * is different: a retracted assertion, hidden everywhere. Shared by the
 * traversal filter and the dashboard "former" rendering so both agree on
 * the cutoff.
 */
export const isRelationCurrentlyValid = (
  relation: Pick<Relation, "validTo" | "invalidatedAt">,
  at: Date = new Date(),
): boolean =>
  !isRelationInvalidated(relation) &&
  (relation.validTo == null || relation.validTo > at);

/**
 * Transaction-time retraction: we stopped believing the assertion itself, as
 * opposed to the fact having stopped being true (which is `validTo`). A
 * retracted relation is excluded from every read, at any `asOf` — we never
 * believed it correctly, so replaying valid time shouldn't resurrect it.
 */
export const isRelationInvalidated = (
  relation: Pick<Relation, "invalidatedAt">,
): boolean => relation.invalidatedAt != null;

/**
 * Full valid-time rule for as-of queries:
 * `validFrom <= asOf AND (validTo IS NULL OR validTo > asOf)`; a null
 * `validFrom` counts as unbounded-past. With no `asOf`, every non-retracted
 * relation passes — valid-time filtering is opt-in and defaults to current
 * state. Retraction (`invalidatedAt`) is *not* opt-in: it applies at every
 * `asOf`, because it says the assertion was wrong rather than that the fact
 * ended. Canonical owner of the as-of predicate; `isRelationCurrentlyValid`
 * is the validTo-only current-state view used for "former" badging.
 */
export const isRelationValidAt = (
  relation: Pick<Relation, "validFrom" | "validTo" | "invalidatedAt">,
  asOf: Date | undefined,
): boolean => {
  if (isRelationInvalidated(relation)) return false;
  if (!asOf) return true;
  if (relation.validFrom && relation.validFrom > asOf) return false;
  return relation.validTo == null || relation.validTo > asOf;
};

export const RelationSchema = z.object({
  id: z.uuid(),
  workspaceId: z.string(),
  fromId: z.uuid(),
  toId: z.uuid(),
  type: z.string(), // e.g. 'WORKS_ON', 'USES'
  weight: z.number().default(RELATION_WEIGHT.BASELINE),
  /**
   * Extraction confidence in [0,1]. Defaults to 0.7 (moderately confident,
   * not certain) when the model omits it or emits an invalid value — see
   * the `.catch(undefined)` in extraction-types.ts, which resolves here.
   * Distinct from `weight`, which is feedback-learned usefulness, not how
   * sure we are the fact is true.
   */
  confidence: z.number().min(0).max(1).default(0.7),
  /**
   * Temporal validity window. `validFrom`/`validTo` null = unbounded on that
   * side. A relation is "currently valid" when `validTo` is null or in the
   * future; `validTo <= now()` marks it a *former* fact (e.g. "X worked at
   * Y" after X left), still stored but renderable with a "former" badge and
   * filterable out of currently-valid traversals.
   */
  validFrom: z.date().nullable().optional(),
  validTo: z.date().nullable().optional(),
  /**
   * Transaction time, the other half of bitemporality: when RenkonOS came to
   * believe the assertion, as opposed to when the fact was true
   * (`validFrom`/`validTo`). Distinct from `createdAt`, which the natural-key
   * upsert refreshes — `recordedAt` is written once and never updated, so
   * past belief state stays reconstructable.
   */
  recordedAt: z.date().optional(),
  /**
   * When we stopped believing the assertion (retraction). Null = still
   * believed. Superseding a fact that genuinely changed sets `validTo`
   * instead; this is for assertions that were wrong, and is filtered out at
   * every `asOf`. See {@link isRelationInvalidated}.
   */
  invalidatedAt: z.date().nullable().optional(),
  metadata: metadataRecord(),
  createdAt: z.date().optional(),
  updatedAt: z.date().optional(),
});

export const EvidenceSchema = z.object({
  id: z.uuid(),
  workspaceId: z.string(),
  entityId: z.uuid().nullable().optional(),
  relationId: z.uuid().nullable().optional(),
  chunkId: z.uuid(),
  metadata: metadataRecord(),
});

export type Entity = z.infer<typeof EntitySchema>;
export type Relation = z.infer<typeof RelationSchema>;
export type Evidence = z.infer<typeof EvidenceSchema>;
export type EntityType = z.infer<typeof EntityTypeSchema>;

/** One edge to close, and the assertion that replaced it. */
export type RelationSupersession = {
  relationId: string;
  validTo: Date;
  supersededBy: string;
};

/** The fields {@link planRelationSupersessions} reads off a candidate edge. */
export type SupersedableRelation = Pick<
  Relation,
  | "id"
  | "fromId"
  | "toId"
  | "type"
  | "validFrom"
  | "validTo"
  | "recordedAt"
  | "invalidatedAt"
>;

/**
 * When an assertion took effect, for ordering purposes: its real-world start
 * if the extractor supplied one, else when we recorded it. Documents rarely
 * date their claims, so belief order is the fallback ordering signal.
 */
const effectiveFrom = (relation: SupersedableRelation, now: Date): Date =>
  relation.validFrom ?? relation.recordedAt ?? now;

/**
 * Chains the live assertions of a single-valued predicate into a
 * non-overlapping timeline, returning the closures needed to make it so.
 *
 * The bug this exists for: "I live in Berlin" then "I moved to Lisbon"
 * produces two `lives_in` edges with different `toId`, neither of which the
 * extractor ever closed, so every current-state read reports two homes
 * (#252). Nothing in the extraction path can see across chunks, so the
 * reconciliation has to happen against what's already stored.
 *
 * Grouped by `(fromId, type)` and ordered by {@link effectiveFrom}, every
 * assertion but the newest is closed at the start of its successor, and
 * points at it via `supersededBy`. That is deliberately order-independent:
 * back-filling an *older* document later closes the old edge rather than the
 * current one, instead of the newest write blindly winning.
 *
 * Multi-valued predicates are skipped entirely — see
 * {@link SINGLE_VALUED_RELATION_TYPES}. Superseded edges keep
 * `invalidatedAt` null: the fact was genuinely true for its interval, so an
 * `asOf` query in that window must still find it.
 */
export function planRelationSupersessions(
  relations: readonly SupersedableRelation[],
  now: Date = new Date(),
): RelationSupersession[] {
  const groups = new Map<string, SupersedableRelation[]>();
  for (const relation of relations) {
    if (!isSingleValuedRelationType(relation.type)) continue;
    if (relation.validTo != null || relation.invalidatedAt != null) continue;
    const key = `${relation.fromId} ${relation.type}`;
    const group = groups.get(key);
    if (group) group.push(relation);
    else groups.set(key, [relation]);
  }

  const closures: RelationSupersession[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // Stable, deterministic order: effective time, then id to break ties, so
    // two assertions with the same date resolve the same way on every re-run.
    const ordered = [...group].sort((a, b) => {
      const delta =
        effectiveFrom(a, now).getTime() - effectiveFrom(b, now).getTime();
      return delta !== 0 ? delta : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    for (let i = 0; i < ordered.length - 1; i++) {
      const current = ordered[i];
      const successor = ordered[i + 1];
      if (!current || !successor) continue;
      if (current.toId === successor.toId) continue;
      // Never close before the edge opened — a zero-length interval is the
      // correct degenerate result for two same-dated conflicting claims.
      const start = current.validFrom;
      const cutoff = effectiveFrom(successor, now);
      closures.push({
        relationId: current.id,
        validTo: start && start > cutoff ? start : cutoff,
        supersededBy: successor.id,
      });
    }
  }
  return closures;
}

/**
 * Canonical text representation of an entity for embedding. Both
 * extraction (writing) and resolution (querying) use this so the
 * vector space stays consistent — a query embedding for "Anthropic
 * (Organization)" matches the stored embedding for the same string.
 *
 * Including the type tag is a small but real lift: it disambiguates
 * "Apple (Organization)" from "apple (Concept)" enough that an
 * embedder won't confuse them. Going further (adding aliases or
 * sample evidence) is plausible future work — keep it simple here so
 * re-embedding cost is bounded as the graph grows.
 */
export const entityEmbeddingText = (name: string, type: string): string =>
  `${name} (${type})`;
