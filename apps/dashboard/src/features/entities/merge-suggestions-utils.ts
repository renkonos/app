import type { MergeSuggestionDto } from "~/server/services";

export type SuggestionKey = string;

export type BulkSelectionState = {
  conflictCount: number;
  conflictMessage: string | null;
  /**
   * Keys of the selected pairs that reuse an entity already claimed by
   * another selected pair. The list marks these rows so the user can see
   * which selections to drop, instead of re-deriving the overlap by eye.
   */
  conflictKeys: Set<SuggestionKey>;
  selectedSuggestions: MergeSuggestionDto[];
};

export const suggestionKey = (suggestion: MergeSuggestionDto): SuggestionKey =>
  `${suggestion.source.id}:${suggestion.target.id}`;

export function getBulkSelectionState(
  suggestions: MergeSuggestionDto[],
  selectedKeys: Set<SuggestionKey>,
): BulkSelectionState {
  const selectedSuggestions = suggestions.filter((suggestion) =>
    selectedKeys.has(suggestionKey(suggestion)),
  );
  const counts = new Map<string, number>();

  for (const suggestion of selectedSuggestions) {
    for (const id of [suggestion.source.id, suggestion.target.id]) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }

  const conflictKeys = new Set(
    selectedSuggestions
      .filter(
        (suggestion) =>
          (counts.get(suggestion.source.id) ?? 0) > 1 ||
          (counts.get(suggestion.target.id) ?? 0) > 1,
      )
      .map(suggestionKey),
  );

  return {
    conflictCount: conflictKeys.size,
    conflictMessage:
      conflictKeys.size > 0
        ? `Bulk merge only applies non-overlapping pairs. ${conflictKeys.size} selected ${conflictKeys.size === 1 ? "pair reuses" : "pairs reuse"} an entity claimed by another pair — they're flagged below.`
        : null,
    conflictKeys,
    selectedSuggestions,
  };
}
