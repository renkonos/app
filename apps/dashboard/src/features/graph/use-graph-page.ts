import {
  useCallback,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  DEFAULT_HOPS,
  type GraphSearchParams,
  type GraphUpdateSearchFn,
} from "./graph-search-params";
import type { GraphNode, GraphPayload } from "./types";
import { useFilteredGraphData } from "./use-filtered-graph-data";
import { useGraphViewport } from "./use-graph-viewport";

/**
 * URL search params are the single source of truth for graph filters —
 * the search input binds straight to `search.q` (written with
 * `replace: true` per keystroke) and the potentially expensive filter
 * pass reads a deferred copy instead of a local echo.
 */
function useGraphSearchState(
  search: GraphSearchParams,
  updateSearch: GraphUpdateSearchFn,
) {
  const setNodeSearch = useCallback(
    (value: string) =>
      updateSearch(
        (prev) => ({ ...prev, q: value.length > 0 ? value : undefined }),
        { replace: true },
      ),
    [updateSearch],
  );

  const setFocusHops = useCallback(
    (hops: number) => updateSearch((prev) => ({ ...prev, hops })),
    [updateSearch],
  );

  // Focusing only sets the focus key (hop depth defaults uniformly when
  // absent); clearing drops both keys in the same navigation.
  const setFocus = useCallback(
    (nodeId: string | null) =>
      updateSearch((prev) =>
        nodeId
          ? { ...prev, focus: nodeId }
          : { ...prev, focus: undefined, hops: undefined },
      ),
    [updateSearch],
  );

  const toggleIsolated = useCallback(
    () =>
      updateSearch((prev) => ({
        ...prev,
        isolated: prev.isolated === "show" ? undefined : "show",
      })),
    [updateSearch],
  );

  /** Absent = free 3D; `flat` = 2.5D. Toggle flips the URL key. */
  const toggleLayout = useCallback(
    () =>
      updateSearch((prev) => ({
        ...prev,
        layout: prev.layout === "flat" ? undefined : "flat",
      })),
    [updateSearch],
  );

  return {
    nodeSearch: search.q ?? "",
    setNodeSearch,
    focusNodeId: search.focus ?? null,
    focusHops: search.hops ?? DEFAULT_HOPS,
    setFocusHops,
    setFocus,
    showIsolated: search.isolated === "show",
    toggleIsolated,
    layoutFlat: search.layout === "flat",
    toggleLayout,
  };
}

type GraphRef = ReturnType<typeof useGraphViewport>["graphRef"];

/**
 * Identity-proof selection: node objects are rebuilt when filters
 * change, so only the id is stored and the node is re-derived from the
 * current graph data. Detail-sheet visibility falls out of it.
 */
function useGraphNodeSelection(nodes: GraphNode[], graphRef: GraphRef) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const selectedNode = selectedNodeId
    ? (nodes.find((n) => n.id === selectedNodeId) ?? null)
    : null;

  const handleNodeClick = useCallback(
    (node: GraphNode) => {
      setSelectedNodeId(node.id);
      graphRef.current?.centerOnNode(node, 1000);
    },
    [graphRef],
  );

  const setIsDetailOpen = useCallback((open: boolean) => {
    if (!open) setSelectedNodeId(null);
  }, []);

  const clearSelection = useCallback(() => setSelectedNodeId(null), []);

  return {
    selectedNodeId,
    selectedNode,
    isDetailOpen: selectedNode !== null,
    setIsDetailOpen,
    clearSelection,
    handleNodeClick,
  };
}

/**
 * Focus changes request a fit once the force engine settles on the new
 * neighborhood (instead of a timer racing the re-layout).
 */
function useFitAfterEngineStop(graphRef: GraphRef) {
  const pendingPaddingRef = useRef<number | null>(null);

  const requestFit = useCallback((padding: number) => {
    pendingPaddingRef.current = padding;
  }, []);

  const handleEngineStop = useCallback(() => {
    const padding = pendingPaddingRef.current;
    if (padding === null) return;
    pendingPaddingRef.current = null;
    graphRef.current?.zoomToFit(1000, padding);
  }, [graphRef]);

  return { requestFit, handleEngineStop };
}

export function useGraphPage(
  initialGraphData: GraphPayload,
  search: GraphSearchParams,
  updateSearch: GraphUpdateSearchFn,
) {
  const viewport = useGraphViewport();
  const { setFocus, ...searchState } = useGraphSearchState(
    search,
    updateSearch,
  );
  const { nodeSearch, focusNodeId, focusHops, showIsolated } = searchState;
  const deferredNodeSearch = useDeferredValue(nodeSearch);

  const graphDataStable = useFilteredGraphData(
    initialGraphData,
    deferredNodeSearch,
    { focusNodeId, focusHops },
    showIsolated,
  );

  const { clearSelection, ...selection } = useGraphNodeSelection(
    graphDataStable.nodes,
    viewport.graphRef,
  );
  const { requestFit, handleEngineStop } = useFitAfterEngineStop(
    viewport.graphRef,
  );

  // Cold start: runtime auto-fits on first settle. Subsequent neighborhood
  // reshapes (isolated toggle, focus, hops) queue a fit for onEngineStop.
  const skipColdFit = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: showIsolated/focusNodeId/focusHops are triggers, not values the effect reads
  useEffect(() => {
    if (skipColdFit.current) {
      skipColdFit.current = false;
      return;
    }
    requestFit(50);
  }, [requestFit, showIsolated, focusNodeId, focusHops]);

  const focusNode = focusNodeId
    ? (graphDataStable.nodes.find((n) => n.id === focusNodeId) ?? null)
    : null;

  const handleFocus = useCallback(
    (nodeId: string) => {
      setFocus(nodeId);
      clearSelection();
      requestFit(80);
    },
    [setFocus, clearSelection, requestFit],
  );

  const handleClearFocus = useCallback(() => {
    setFocus(null);
    requestFit(50);
  }, [setFocus, requestFit]);

  return {
    ...viewport,
    ...searchState,
    ...selection,
    focusNode,
    graphDataStable,
    handleEngineStop,
    handleFocus,
    handleClearFocus,
  };
}
