import { useMemo } from "react";
import {
  buildFilteredGraphData,
  decorateGraphData,
} from "./build-filtered-graph-data";
import type { GraphForceGraphData, GraphPayload } from "./types";

export type FilteredGraphData = GraphForceGraphData & {
  matchedIds: Set<string>;
  /** Degree-0 nodes in the workspace, whether or not they're rendered. */
  isolatedCount: number;
};

export type FocusOptions = {
  focusNodeId: string | null;
  focusHops: number;
};

/**
 * Two-stage memo: decoration depends on the loader payload alone so
 * node/link identities survive search/focus changes (force-graph keeps
 * simulation coordinates on them); the second stage only filters those
 * stable references.
 */
export function useFilteredGraphData(
  initialGraphData: GraphPayload,
  nodeSearch: string,
  focus: FocusOptions = { focusNodeId: null, focusHops: 1 },
  showIsolated = false,
): FilteredGraphData {
  const { focusNodeId, focusHops } = focus;
  const base = useMemo(
    () => decorateGraphData(initialGraphData),
    [initialGraphData],
  );
  return useMemo(
    () =>
      buildFilteredGraphData(
        base,
        nodeSearch,
        { focusNodeId, focusHops },
        showIsolated,
      ),
    [base, nodeSearch, focusNodeId, focusHops, showIsolated],
  );
}
