import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  type MergeSuggestionDto,
  mergeEntities,
  mergeEntitiesBulk,
} from "~/server/services";

type MergeEntitiesVars = {
  sourceId: string;
  targetId: string;
};

export function useMergeSuggestionMutations(
  workspaceId: string,
  queryKey: readonly unknown[],
  onMerged?: () => void,
  onBulkSuccess?: () => void,
) {
  const qc = useQueryClient();

  const singleMergeMutation = useMutation({
    mutationFn: (vars: MergeEntitiesVars) =>
      mergeEntities({
        data: { workspaceId, sourceId: vars.sourceId, targetId: vars.targetId },
      }),
    onSuccess: () => {
      toast.success("Entities merged");
      qc.invalidateQueries({ queryKey });
      onMerged?.();
    },
    onError: (e) => {
      toast.error(
        `Merge failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    },
  });

  const bulkMergeMutation = useMutation({
    mutationFn: (suggestions: MergeSuggestionDto[]) =>
      mergeEntitiesBulk({
        data: {
          workspaceId,
          merges: suggestions.map((suggestion) => ({
            sourceId: suggestion.source.id,
            targetId: suggestion.target.id,
          })),
        },
      }),
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(`Bulk merge failed: ${result.error.message}`);
        return;
      }
      toast.success(
        result.merged === 1
          ? "1 entity pair merged"
          : `${result.merged} entity pairs merged`,
      );
      onBulkSuccess?.();
      qc.invalidateQueries({ queryKey });
      onMerged?.();
    },
    onError: (e) => {
      toast.error(
        `Bulk merge failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    },
  });

  return { singleMergeMutation, bulkMergeMutation };
}
