import { okAsync, type ResultAsync } from "@onrails/result";
import { EntityTypeSchema, RELATION_LABELS } from "@renkonos/core";
import type { InferenceProvider } from "@renkonos/inference";
import { performExtraction } from "./extraction-prompt";
import type {
  ExtractionSidecar,
  SidecarExtraction,
} from "./extraction-sidecar-client";
import type {
  ExtractedEntity,
  ExtractedRelation,
  ExtractionOutcome,
  ExtractionResult,
} from "./extraction-types";

/** GLiNER entity labels = our entity types minus the "Unknown" sentinel. */
export const SIDECAR_ENTITY_LABELS: string[] = EntityTypeSchema.options.filter(
  (t) => t !== "Unknown",
);

/** GLiREL candidate relation labels = the curated core vocabulary. */
export const SIDECAR_RELATION_LABELS: string[] = [...RELATION_LABELS];

/**
 * Candidate floor sent to the sidecar. Kept at or below the keep-threshold so
 * the sidecar returns near-miss spans too; the client then filters relations
 * down to the configured threshold before returning the sidecar's result.
 */
const SIDECAR_CANDIDATE_FLOOR = 0.3;

export type SidecarExtractionDeps = {
  sidecar: ExtractionSidecar;
  inference: InferenceProvider;
  /** Keep bar: sidecar spans/relations at or above this skip the LLM. */
  threshold: number;
};

/**
 * Maps a raw sidecar payload into the canonical {@link ExtractionResult}.
 * Entity labels outside {@link EntityTypeSchema} are dropped (the sidecar is
 * zero-shot and can echo an off-list label); relation scores become the
 * relation `confidence`. Relation `type` stays the free-form label the sidecar
 * emitted — the persistence layer treats it as an opaque string.
 */
export const mapSidecarToExtractionResult = (
  raw: SidecarExtraction,
): ExtractionResult => {
  const entities: ExtractedEntity[] = [];
  for (const e of raw.entities) {
    const type = EntityTypeSchema.safeParse(e.label);
    if (!type.success) continue;
    entities.push({ name: e.text, type: type.data, metadata: {} });
  }
  const relations: ExtractedRelation[] = raw.relations.map((r) => ({
    fromName: r.from,
    toName: r.to,
    type: r.label,
    confidence: r.score,
    metadata: {},
  }));
  return { entities, relations };
};

/** Keep only spans/relations whose score clears the keep threshold. */
const highConfidence = (
  result: ExtractionResult,
  threshold: number,
): ExtractionResult => ({
  // Entities carry no score post-map, so a mapped sidecar entity is only
  // present when it already cleared the sidecar floor; the confidence gate
  // applies to relations, where the score survives as `confidence`.
  entities: result.entities,
  relations: result.relations.filter((r) => (r.confidence ?? 0) >= threshold),
});

/**
 * Sidecar decision, computed without touching the LLM so a sidecar failure can
 * be recovered independently of any downstream LLM error.
 * - `done` — sidecar found something; use its high-confidence spans as-is.
 *   A chunk with many candidate relations (dense narrative/catalogue text)
 *   routinely has a few fall below the bar without the rest being wrong —
 *   dropping just those, instead of discarding the fast path for the whole
 *   chunk, is what keeps this sub-second — treating any one weak relation as
 *   disqualifying sent nearly every chunk through the LLM anyway.
 * - `llm`  — sidecar failed/timed out/found nothing; run the LLM alone.
 */
type SidecarPlan = { kind: "done"; result: ExtractionResult } | { kind: "llm" };

/**
 * Extraction with the sidecar in front of the LLM.
 *
 * 1. Ask the sidecar for candidates (floored below the keep threshold).
 * 2. On any sidecar error/timeout → full LLM extraction (whole-chunk degrade).
 * 3. If the sidecar found any entities or relations at all → return its
 *    high-confidence spans (fast path, no LLM); weak relations are dropped,
 *    not treated as disqualifying the whole chunk.
 * 4. Otherwise (sidecar found nothing) run the LLM alone.
 */
export const extractWithSidecar = (
  deps: SidecarExtractionDeps,
  text: string,
  model?: string,
  traceId?: string,
): ResultAsync<ExtractionOutcome, Error> => {
  const floor = Math.min(deps.threshold, SIDECAR_CANDIDATE_FLOOR);
  const runLlm = () => performExtraction(deps.inference, text, model, traceId);

  const plan = deps.sidecar
    .extract(text, {
      entityLabels: SIDECAR_ENTITY_LABELS,
      relationLabels: SIDECAR_RELATION_LABELS,
      threshold: floor,
    })
    .map(mapSidecarToExtractionResult)
    .map((mapped): SidecarPlan => {
      const hasCandidates =
        mapped.entities.length > 0 || mapped.relations.length > 0;
      return hasCandidates
        ? { kind: "done", result: highConfidence(mapped, deps.threshold) }
        : { kind: "llm" };
    })
    .recover(() => okAsync<SidecarPlan>({ kind: "llm" }));

  return plan.andThen((p) =>
    p.kind === "done" ? okAsync({ result: p.result }) : runLlm(),
  );
};
