import { WorkspaceIdSchema } from "@renkonos/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getDashboardServices } from "~/server/agent/services";
import { authMiddleware } from "~/server/middleware/session";
import type { MergeSuggestionDto } from "./dto";
import { unwrapOrThrow } from "./unwrap";

const SuggestMergesInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  limit: z.number().optional(),
  minConfidence: z.number().optional(),
});

type SuggestMergesInput = z.infer<typeof SuggestMergesInputSchema>;

const MergePairSchema = z.object({
  sourceId: z.string(),
  targetId: z.string(),
});

const MergeEntitiesInputSchema = MergePairSchema.extend({
  workspaceId: WorkspaceIdSchema,
});

const MergeEntitiesBulkInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  merges: z.array(MergePairSchema),
});

type MergeEntitiesInput = z.infer<typeof MergeEntitiesInputSchema>;
type MergeEntitiesBulkInput = z.infer<typeof MergeEntitiesBulkInputSchema>;
type MergePair = z.infer<typeof MergePairSchema>;
type MergeEntitiesResult = { ok: true };

export type MergeEntitiesBulkError =
  | { code: "identical_source_target"; message: string }
  | { code: "duplicate_entity_in_batch"; message: string };

/** Outcome of a single pair within a bulk merge. */
export type MergePairResult =
  | { ok: true; sourceId: string; targetId: string }
  | { ok: false; sourceId: string; targetId: string; message: string };

/**
 * Bulk merges are applied pair-by-pair (no cross-package transaction), so a
 * mid-batch repo failure leaves earlier merges applied. `results` makes that
 * partial application visible per pair; `merged` counts only the successes.
 */
export type MergeEntitiesBulkResult =
  | { ok: true; merged: number; results: MergePairResult[] }
  | { ok: false; error: MergeEntitiesBulkError };

/** Suggest pairs of likely-duplicate entities in the given profile. */
export const suggestMerges = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: SuggestMergesInput) => SuggestMergesInputSchema.parse(data))
  .handler(async ({ data }): Promise<MergeSuggestionDto[]> => {
    const { resolutionService } = await getDashboardServices();
    const suggestions = await unwrapOrThrow(
      resolutionService.suggestMerges(data.workspaceId, {
        limit: data.limit,
        minConfidence: data.minConfidence,
      }),
    );
    return suggestions.map((s) => ({
      source: {
        id: s.source.id,
        name: s.source.name,
        type: s.source.type,
      },
      target: {
        id: s.target.id,
        name: s.target.name,
        type: s.target.type,
      },
      confidence: s.confidence,
      reason: s.reason,
    }));
  });

/** Apply a merge: redirect all relations and evidence from source → target. */
export const mergeEntities = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: MergeEntitiesInput) => MergeEntitiesInputSchema.parse(data))
  .handler(async ({ data }): Promise<MergeEntitiesResult> => {
    const { entityRepo } = await getDashboardServices();
    await unwrapOrThrow(
      entityRepo.mergeEntities(data.sourceId, data.targetId, data.workspaceId),
    );
    return { ok: true as const };
  });

/**
 * Reject batches that merge an entity into itself or reuse an entity across
 * pairs. Runs fully before any merge executes, so an invalid batch never
 * applies partially.
 */
function validateMergeBatch(
  merges: MergePair[],
): MergeEntitiesBulkError | null {
  const seenIds = new Set<string>();
  for (const { sourceId, targetId } of merges) {
    if (sourceId === targetId) {
      return {
        code: "identical_source_target",
        message: "Bulk merge includes a source and target that are identical.",
      };
    }
    if (seenIds.has(sourceId) || seenIds.has(targetId)) {
      return {
        code: "duplicate_entity_in_batch",
        message:
          "Bulk merge selections cannot reuse the same entity across multiple pairs.",
      };
    }
    seenIds.add(sourceId);
    seenIds.add(targetId);
  }
  return null;
}

export const mergeEntitiesBulk = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: MergeEntitiesBulkInput) =>
    MergeEntitiesBulkInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<MergeEntitiesBulkResult> => {
    const invalid = validateMergeBatch(data.merges);
    if (invalid) return { ok: false, error: invalid };

    const { entityRepo } = await getDashboardServices();
    const results: MergePairResult[] = [];
    for (const { sourceId, targetId } of data.merges) {
      const row = await entityRepo
        .mergeEntities(sourceId, targetId, data.workspaceId)
        .match<MergePairResult>(
          () => ({ ok: true, sourceId, targetId }),
          (error) => ({
            ok: false,
            sourceId,
            targetId,
            message: error.message,
          }),
        );
      results.push(row);
    }

    return {
      ok: true,
      merged: results.filter((row) => row.ok).length,
      results,
    };
  });
