import { describe, expect, test } from "bun:test";
import type { MergeSuggestionDto } from "~/server/services";
import {
  getBulkSelectionState,
  suggestionKey,
} from "./merge-suggestions-utils";

const pair = (sourceId: string, targetId: string): MergeSuggestionDto => ({
  source: { id: sourceId, name: sourceId, type: "person" },
  target: { id: targetId, name: targetId, type: "person" },
  confidence: 0.9,
  reason: "similar name",
});

const keysOf = (...suggestions: MergeSuggestionDto[]) =>
  new Set(suggestions.map(suggestionKey));

describe("getBulkSelectionState", () => {
  test("reports no conflict for disjoint pairs", () => {
    const a = pair("a", "b");
    const b = pair("c", "d");

    const state = getBulkSelectionState([a, b], keysOf(a, b));

    expect(state.selectedSuggestions).toEqual([a, b]);
    expect(state.conflictCount).toBe(0);
    expect(state.conflictKeys.size).toBe(0);
    expect(state.conflictMessage).toBeNull();
  });

  test("ignores unselected suggestions when detecting overlap", () => {
    const selected = pair("a", "b");
    const overlapping = pair("b", "c");

    const state = getBulkSelectionState(
      [selected, overlapping],
      keysOf(selected),
    );

    expect(state.conflictCount).toBe(0);
    expect(state.selectedSuggestions).toEqual([selected]);
  });

  test("flags every pair that reuses an entity, not just the later one", () => {
    const a = pair("a", "b");
    const b = pair("b", "c");

    const state = getBulkSelectionState([a, b], keysOf(a, b));

    // Both rows are marked so the user can pick which one to drop; naming
    // only one would hide half the overlap.
    expect(state.conflictKeys).toEqual(keysOf(a, b));
    expect(state.conflictCount).toBe(2);
    expect(state.conflictMessage).toContain("2 selected pairs reuse");
  });

  test("detects overlap on a shared target as well as a shared source", () => {
    const a = pair("a", "keep");
    const b = pair("b", "keep");

    const state = getBulkSelectionState([a, b], keysOf(a, b));

    expect(state.conflictKeys).toEqual(keysOf(a, b));
  });

  test("leaves disjoint pairs unflagged alongside a conflicting group", () => {
    const a = pair("a", "b");
    const b = pair("b", "c");
    const clean = pair("x", "y");

    const state = getBulkSelectionState([a, b, clean], keysOf(a, b, clean));

    expect(state.conflictKeys).toEqual(keysOf(a, b));
    expect(state.conflictKeys.has(suggestionKey(clean))).toBe(false);
  });

  test("singularizes the conflict message for a single flagged pair", () => {
    const a = pair("a", "a");

    const state = getBulkSelectionState([a], keysOf(a));

    expect(state.conflictCount).toBe(1);
    expect(state.conflictMessage).toContain("1 selected pair reuses");
  });
});
