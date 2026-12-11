import { z } from "zod";
import { nullableString } from "../lib/schema-kit";

/**
 * Per-query diagnostic trace (#110). One turn (a `traceId`) can emit several
 * `retrieval` events (the agent may call search more than once) and one
 * `generation` event. Rows are append-only so writes stay pure inserts —
 * safe to fire detached off the query path.
 */
export const QueryTraceKindSchema = z.enum([
  "retrieval",
  "generation",
  "compaction",
]);
export type QueryTraceKind = z.infer<typeof QueryTraceKindSchema>;

/** One retrieved chunk with the per-branch + rerank scores that ranked it. */
export const RetrievalTraceHitSchema = z.object({
  chunkId: z.uuid(),
  /** null when the hit has no vector distance (lexical/graph-only match). */
  distance: z.number().nullable(),
  lexicalScore: z.number().optional(),
  graphScore: z.number().optional(),
  rerankScore: z.number().optional(),
});
export type RetrievalTraceHit = z.infer<typeof RetrievalTraceHitSchema>;

export const RetrievalTracePayloadSchema = z.object({
  kind: z.literal("retrieval"),
  hits: z.array(RetrievalTraceHitSchema),
  embeddingModel: z.string().nullable(),
  latencyMs: z.number().int().nonnegative().nullable(),
});

export const GenerationTracePayloadSchema = z.object({
  kind: z.literal("generation"),
  model: z.string().nullable(),
  /** Hash of the assembled prompt — correlate answers to identical prompts. */
  promptHash: z.string().nullable(),
  answer: z.string().nullable(),
  latencyMs: z.number().int().nonnegative().nullable(),
});

/**
 * Emitted when history compaction elides tool results to fit the context
 * window. Shares the turn's `traceId`, so an answer degraded by compaction can
 * be traced to what was dropped to make room for it.
 */
export const CompactionTracePayloadSchema = z.object({
  kind: z.literal("compaction"),
  estimatedTokensBefore: z.number().int().nonnegative(),
  estimatedTokensAfter: z.number().int().nonnegative(),
  elidedResults: z.number().int().nonnegative(),
  /** Index of the newest message touched by elision; -1 when nothing was. */
  watermarkIndex: z.number().int().min(-1),
  contextLength: z.number().int().positive().nullable(),
  /** Whole leading messages dropped by the last-resort stage (#351). */
  droppedMessages: z.number().int().nonnegative(),
});

export const QueryTracePayloadSchema = z.discriminatedUnion("kind", [
  RetrievalTracePayloadSchema,
  GenerationTracePayloadSchema,
  CompactionTracePayloadSchema,
]);
export type QueryTracePayload = z.infer<typeof QueryTracePayloadSchema>;

export const QueryTraceSchema = z.object({
  id: z.uuid(),
  traceId: z.string().min(1),
  workspaceId: z.uuid(),
  kind: QueryTraceKindSchema,
  query: nullableString(),
  payload: QueryTracePayloadSchema,
  createdAt: z.date(),
});
export type QueryTrace = z.infer<typeof QueryTraceSchema>;
