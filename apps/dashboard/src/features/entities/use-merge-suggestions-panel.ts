import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { fetchServerList } from "~/server/response";
import { type MergeSuggestionDto, suggestMerges } from "~/server/services";
import {
  getBulkSelectionState,
  type SuggestionKey,
  suggestionKey,
} from "./merge-suggestions-utils";
import { useMergeSuggestionMutations } from "./use-merge-suggestion-mutations";

export function useMergeSuggestionsPanel(
  workspaceId: string,
  onMerged?: () => void,
) {
  const qc = useQueryClient();
  const queryKey = ["merge-suggestions", workspaceId] as const;
  const [selectedKeys, setSelectedKeys] = useState<Set<SuggestionKey>>(
    () => new Set(),
  );
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);

  const query = useQuery<MergeSuggestionDto[]>({
    queryKey,
    queryFn: () =>
      fetchServerList(() => suggestMerges({ data: { workspaceId } })),
    refetchOnWindowFocus: false,
  });

  const { singleMergeMutation, bulkMergeMutation } =
    useMergeSuggestionMutations(workspaceId, queryKey, onMerged, () => {
      setSelectedKeys(new Set());
      setBulkConfirmOpen(false);
    });

  const suggestions = query.data ?? [];
  const selection = useMemo(
    () => getBulkSelectionState(suggestions, selectedKeys),
    [selectedKeys, suggestions],
  );

  const toggleSuggestion = (
    suggestion: MergeSuggestionDto,
    checked: boolean,
  ) => {
    const key = suggestionKey(suggestion);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const toggleAllSuggestions = (checked: boolean) => {
    setSelectedKeys(() =>
      checked ? new Set(suggestions.map(suggestionKey)) : new Set(),
    );
  };

  return {
    query,
    suggestions,
    selectedKeys,
    bulkConfirmOpen,
    setBulkConfirmOpen,
    selection,
    singleMergeMutation,
    bulkMergeMutation,
    toggleSuggestion,
    toggleAllSuggestions,
    // Re-reads the suggestion query; the server recomputes on each fetch.
    refresh: () => qc.invalidateQueries({ queryKey }),
  };
}
