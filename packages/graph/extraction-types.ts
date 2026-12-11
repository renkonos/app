import {
  EntityTypeSchema,
  type IngestionTelemetryContext,
} from "@renkonos/core";
import type { InferenceProvider, TokenUsage } from "@renkonos/inference";
import type { ChunkRepository } from "@renkonos/storage";
import { z } from "zod";
import type { ExtractionSidecar } from "./extraction-sidecar-client";

const ExtractedEntitySchema = z.object({
  name: z.string().min(1),
  type: EntityTypeSchema,
  metadata: z.record(z.string(), z.unknown()).default({}),
});

/**
 * Models don't reliably follow the `fromName`/`toName`/`type` field names even
 * with a JSON schema — many emit the natural triple vocabulary
 * (`subject`/`object`/`relation`) or `from`/`to`/`predicate`. Normalize those
 * aliases to the canonical keys before validation so a whole chunk's relations
 * aren't discarded over naming. Canonical keys win when both are present.
 */
const RELATION_KEY_ALIASES: Record<"fromName" | "toName" | "type", string[]> = {
  fromName: ["fromName", "subject", "from", "head", "source"],
  toName: ["toName", "object", "to", "tail", "target"],
  type: ["type", "relation", "predicate", "label"],
};

const normalizeRelationKeys = (value: unknown): unknown => {
  if (value == null || typeof value !== "object") return value;
  const row = value as Record<string, unknown>;
  const pick = (keys: string[]): unknown => {
    for (const key of keys) {
      if (row[key] != null) return row[key];
    }
    return undefined;
  };
  return {
    ...row,
    fromName: pick(RELATION_KEY_ALIASES.fromName),
    toName: pick(RELATION_KEY_ALIASES.toName),
    type: pick(RELATION_KEY_ALIASES.type),
  };
};

const ExtractedRelationSchema = z.preprocess(
  normalizeRelationKeys,
  z.object({
    fromName: z.string().min(1),
    toName: z.string().min(1),
    type: z.string().min(1),
    /**
     * Model-supplied confidence in [0,1] that the relation holds. Optional —
     * persistence defaults a missing value to 0.7 (see RelationSchema). A
     * value outside the range or of the wrong type is dropped (`.catch`)
     * rather than failing the whole extraction, so one stray number doesn't
     * discard a chunk's relations.
     */
    confidence: z.number().min(0).max(1).optional().catch(undefined),
    /**
     * Optional temporal hints as ISO-8601 strings. `validTo` lets the model
     * mark a fact that has ended ("X worked at Y until 2021"); persistence
     * parses these into dates. A non-date string is dropped, not fatal.
     */
    validFrom: z.iso.datetime().optional().catch(undefined),
    validTo: z.iso.datetime().optional().catch(undefined),
    metadata: z.record(z.string(), z.unknown()).default({}),
  }),
);

export const ExtractionResultSchema = z.object({
  entities: z.array(ExtractedEntitySchema),
  relations: z.array(ExtractedRelationSchema),
});

export type ExtractedEntity = z.infer<typeof ExtractedEntitySchema>;
export type ExtractedRelation = z.infer<typeof ExtractedRelationSchema>;
export type ExtractionResult = z.infer<typeof ExtractionResultSchema>;

/**
 * An extraction result plus the real LLM token usage that produced it (#107).
 * `usage` is absent on the sidecar fast path (no LLM call) and whenever the
 * provider omits a usage block.
 */
export type ExtractionOutcome = {
  result: ExtractionResult;
  usage?: TokenUsage;
  /** Model the provider reports it served, when it says. */
  model?: string;
};

export function parseExtractionResultValue(
  value: unknown,
): ExtractionResult | null {
  const parsed = ExtractionResultSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export type ExtractFromArtifactSummary = {
  artifactId: string;
  chunksTotal: number;
  chunksExtracted: number;
  chunksSkipped: number;
};

export type ExtractFromArtifactOptions = {
  model?: string;
  traceId?: string;
  /**
   * When true, re-extract chunks that already have evidence rows. Default
   * false — idempotent re-runs skip already-processed chunks.
   */
  force?: boolean;
};

export type ExtractFromArtifactRunOptions = ExtractFromArtifactOptions & {
  concurrency?: number;
  signal?: AbortSignal;
  telemetryContext?: IngestionTelemetryContext;
};

export type ChunkProviderModel = { provider?: string; model?: string };

export type ExtractChunkOptions = {
  model?: string;
  traceId?: string;
  chunkRepo?: ChunkRepository;
  chunkIndex?: number;
  telemetryContext?: IngestionTelemetryContext;
  /** The pool's abort; cancels the in-flight LLM call where the provider can. */
  signal?: AbortSignal;
};

export type ExtractionServiceConstructorOptions = {
  inference?: InferenceProvider;
  chunkRepo?: ChunkRepository;
  /**
   * Inject an extraction sidecar (bypasses settings-based construction).
   * Primarily for tests; production builds it from
   * `settings.inference.extraction.sidecar`.
   */
  sidecar?: ExtractionSidecar;
};
