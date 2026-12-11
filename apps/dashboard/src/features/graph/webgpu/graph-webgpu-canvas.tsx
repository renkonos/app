import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { GraphCanvasLoading } from "../graph-canvas-loading";
import { GraphEmptyState } from "../graph-empty-state";
import type {
  GraphForceGraphData,
  GraphNode,
  GraphViewController,
  ViewportDimensions,
} from "../types";
import { useDocumentAppearanceKey } from "../use-document-appearance-key";
import type { GraphLayoutMode, GraphWebgpuRuntime } from "./runtime";

type GraphWebgpuCanvasProps = {
  graphRef: RefObject<GraphViewController | undefined>;
  containerRef: RefObject<HTMLDivElement | null>;
  dimensions: ViewportDimensions;
  graphDataStable: GraphForceGraphData;
  initialNodeCount: number;
  selectedNodeId: string | null;
  matchedIds: Set<string>;
  onNodeClick: (node: GraphNode) => void;
  onEngineStop: () => void;
  /** Neither WebGPU nor WebGL2 initialized; parent should swap renderers. */
  onRendererUnavailable: () => void;
  /** Absent = free-Z 3D. */
  layoutMode?: GraphLayoutMode;
};

type RuntimeCallbacks = {
  onNodeClick: (node: GraphNode) => void;
  onEngineStop: () => void;
  onRendererUnavailable: () => void;
};

type RuntimeState =
  | { status: "loading" }
  | { status: "ready"; runtime: GraphWebgpuRuntime }
  | { status: "error" };

/**
 * Creates the runtime once per mount via dynamic import so three stays
 * out of the SSR pass and the main chunk. Callbacks route through a ref
 * so the runtime never has to be rebuilt when handlers change identity.
 * `layoutMode` is a create-time option — flipping it remounts the runtime.
 */
function useWebgpuRuntime(
  mountRef: RefObject<HTMLDivElement | null>,
  labelLayerRef: RefObject<HTMLDivElement | null>,
  callbacks: RuntimeCallbacks,
  enabled: boolean,
  layoutMode: GraphLayoutMode,
): RuntimeState {
  const [state, setState] = useState<RuntimeState>({ status: "loading" });
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  useEffect(() => {
    const mount = mountRef.current;
    const labelLayer = labelLayerRef.current;
    if (!enabled || !mount || !labelLayer) return;
    let disposed = false;
    let runtime: GraphWebgpuRuntime | null = null;

    void import("./runtime")
      .then(async ({ GraphWebgpuRuntime }) => {
        const created = await GraphWebgpuRuntime.create({
          container: mount,
          labelLayer,
          dimensions: { width: mount.offsetWidth, height: mount.offsetHeight },
          layoutMode,
          onNodeClick: (node) => callbacksRef.current.onNodeClick(node),
          onEngineStop: () => callbacksRef.current.onEngineStop(),
        });
        if (disposed) {
          created.dispose();
          return;
        }
        runtime = created;
        setState({ status: "ready", runtime: created });
      })
      .catch(() => {
        if (disposed) return;
        setState({ status: "error" });
        callbacksRef.current.onRendererUnavailable();
      });

    return () => {
      disposed = true;
      runtime?.dispose();
      setState({ status: "loading" });
    };
  }, [enabled, mountRef, labelLayerRef, layoutMode]);

  return state;
}

/** Prop → runtime sync; each effect maps one prop to one runtime call. */
function useRuntimeSync(
  state: RuntimeState,
  props: Pick<
    GraphWebgpuCanvasProps,
    | "graphRef"
    | "graphDataStable"
    | "selectedNodeId"
    | "matchedIds"
    | "dimensions"
  >,
  appearanceKey: string,
  onLayoutReset: () => void,
): void {
  const runtime = state.status === "ready" ? state.runtime : null;
  const { graphRef, graphDataStable, selectedNodeId, matchedIds, dimensions } =
    props;

  useEffect(() => {
    if (!runtime) return;
    graphRef.current = runtime.controller;
    return () => {
      graphRef.current = undefined;
    };
  }, [runtime, graphRef]);

  useEffect(() => {
    if (!runtime) return;
    onLayoutReset();
    runtime.setData(graphDataStable);
  }, [runtime, graphDataStable, onLayoutReset]);

  useEffect(() => {
    runtime?.setEmphasis(selectedNodeId, matchedIds);
  }, [runtime, selectedNodeId, matchedIds]);

  useEffect(() => {
    runtime?.setSize(dimensions);
  }, [runtime, dimensions]);

  // Key off live document attributes — color mode mutates `.dark`
  // outside React render; theme-context alone races CSS vars.
  useEffect(() => {
    void appearanceKey;
    runtime?.refreshTheme();
  }, [runtime, appearanceKey]);
}

export function GraphWebgpuCanvas({
  graphRef,
  containerRef,
  dimensions,
  graphDataStable,
  initialNodeCount,
  selectedNodeId,
  matchedIds,
  onNodeClick,
  onEngineStop,
  onRendererUnavailable,
  layoutMode = "free",
}: GraphWebgpuCanvasProps) {
  const appearanceKey = useDocumentAppearanceKey();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const labelLayerRef = useRef<HTMLDivElement | null>(null);
  const hasNodes = initialNodeCount > 0;
  const [layoutReady, setLayoutReady] = useState(false);

  const handleEngineStop = useCallback(() => {
    setLayoutReady(true);
    onEngineStop();
  }, [onEngineStop]);

  const onLayoutReset = useCallback(() => {
    setLayoutReady(false);
  }, []);

  const state = useWebgpuRuntime(
    mountRef,
    labelLayerRef,
    {
      onNodeClick,
      onEngineStop: handleEngineStop,
      onRendererUnavailable,
    },
    hasNodes,
    layoutMode,
  );
  useRuntimeSync(
    state,
    { graphRef, graphDataStable, selectedNodeId, matchedIds, dimensions },
    appearanceKey,
    onLayoutReset,
  );

  const showBoot = hasNodes && (state.status === "loading" || !layoutReady);

  return (
    <div ref={containerRef} className="w-full h-full relative">
      {!hasNodes && <GraphEmptyState />}
      <div ref={mountRef} className="absolute inset-0" />
      <div
        ref={labelLayerRef}
        className="absolute inset-0 overflow-hidden pointer-events-none"
        // Keep the host mounted for the runtime, but hide leftover DOM
        // labels while the boot overlay is up (Strict Mode remount /
        // dispose→recreate race, and while layout is still piled).
        aria-hidden={showBoot}
        hidden={showBoot}
      />
      {showBoot && (
        <GraphCanvasLoading
          label={
            state.status === "loading"
              ? "Starting WebGPU renderer…"
              : "Laying out graph…"
          }
        />
      )}
    </div>
  );
}
