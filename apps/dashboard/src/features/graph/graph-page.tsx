import { useSidebar } from "@renkonos/ui";
import { Info, Palette, SlidersHorizontal } from "lucide-react";
import * as React from "react";
import { useShellPanels, useShellView } from "~/layout/shell/workbench-views";
import { GraphControlsPanel } from "./graph-controls-panel";
import { GraphFocusChip } from "./graph-focus-chip";
import { GraphForceCanvas } from "./graph-force-canvas";
import { GraphHudControls } from "./graph-hud-controls";
import { GraphLegend, GraphLegendContent } from "./graph-legend";
import type {
  GraphSearchParams,
  GraphUpdateSearchFn,
} from "./graph-search-params";
import { GraphStatusOverlay } from "./graph-status-overlay";
import { GraphToolbar } from "./graph-toolbar";
import { NodeDetailPanel, NodeDetailSheet } from "./node-detail-sheet";
import type { GraphNode, GraphPayload } from "./types";
import { useGraphPage } from "./use-graph-page";
import { GraphWebgpuCanvas } from "./webgpu/graph-webgpu-canvas";

export type GraphPageProps = {
  initialGraphData: GraphPayload;
  search: GraphSearchParams;
  updateSearch: GraphUpdateSearchFn;
};

type GraphCanvasProps = React.ComponentProps<typeof GraphForceCanvas> & {
  renderer: GraphSearchParams["renderer"];
  layout: GraphSearchParams["layout"];
};

type GraphPageModel = ReturnType<typeof useGraphPage>;

/**
 * WebGPU renderer by default (three falls back to WebGL2 on its own);
 * ?renderer=2d opts out, and a failed init swaps to the 2D canvas.
 * Same props, same controller contract, so all HUD/selection chrome
 * is shared. Default force is free-Z 3D with full polar orbit;
 * ?layout=flat pins Z and soft-clamps tilt (honest degree→size).
 */
function GraphCanvas({ renderer, layout, ...canvasProps }: GraphCanvasProps) {
  const [webgpuFailed, setWebgpuFailed] = React.useState(false);
  return renderer === "2d" || webgpuFailed ? (
    <GraphForceCanvas {...canvasProps} />
  ) : (
    <GraphWebgpuCanvas
      {...canvasProps}
      layoutMode={layout === "flat" ? "flat" : "free"}
      onRendererUnavailable={() => setWebgpuFailed(true)}
    />
  );
}

type GraphStageProps = {
  page: GraphPageModel;
  search: GraphSearchParams;
  initialGraphData: GraphPayload;
  isMobile: boolean;
  onNodeClick: (node: GraphNode) => void;
};

/** Canvas + HUD overlays; extracted so GraphPage stays under the LOC lint. */
const GraphStage = ({
  page,
  search,
  initialGraphData,
  isMobile,
  onNodeClick,
}: GraphStageProps) => (
  <div
    ref={page.fullscreenRef}
    className="group relative flex-1 overflow-hidden bg-background"
  >
    <GraphHudControls
      isFullscreen={page.isFullscreen}
      showIsolated={page.showIsolated}
      isolatedCount={page.graphDataStable.isolatedCount}
      showLayoutToggle={search.renderer !== "2d"}
      layoutFlat={page.layoutFlat}
      onZoomIn={page.handleZoomIn}
      onZoomOut={page.handleZoomOut}
      onFitView={page.handleFitView}
      onToggleIsolated={page.toggleIsolated}
      onToggleLayout={page.toggleLayout}
      onToggleFullscreen={page.handleFullscreenToggle}
    />
    <GraphStatusOverlay
      nodeCount={page.graphDataStable.nodes.length}
      linkCount={page.graphDataStable.links.length}
      truncated={initialGraphData.truncated}
      totalEntities={initialGraphData.totalEntities}
    />
    {isMobile && (
      <GraphLegend
        nodes={page.graphDataStable.nodes}
        links={page.graphDataStable.links}
      />
    )}
    <GraphFocusChip
      focusNodeId={page.focusNodeId}
      focusNode={page.focusNode}
      hops={page.focusHops}
      onHopsChange={page.setFocusHops}
      onClear={page.handleClearFocus}
    />
    <GraphCanvas
      renderer={search.renderer}
      layout={search.layout}
      graphRef={page.graphRef}
      containerRef={page.containerRef}
      dimensions={page.dimensions}
      graphDataStable={page.graphDataStable}
      initialNodeCount={initialGraphData.nodes.length}
      selectedNodeId={page.selectedNodeId}
      matchedIds={page.graphDataStable.matchedIds}
      onNodeClick={onNodeClick}
      onEngineStop={page.handleEngineStop}
    />
  </div>
);

function useGraphPrimaryViews(
  page: GraphPageModel,
  renderer: GraphSearchParams["renderer"],
) {
  const controlsView = React.useMemo(
    () => ({
      title: "Controls",
      icon: <SlidersHorizontal className="size-3.5 shrink-0" aria-hidden />,
      body: (
        <GraphControlsPanel
          nodeSearch={page.nodeSearch}
          onNodeSearchChange={page.setNodeSearch}
          focusNodeId={page.focusNodeId}
          focusNode={page.focusNode}
          hops={page.focusHops}
          onHopsChange={page.setFocusHops}
          onClearFocus={page.handleClearFocus}
          showIsolated={page.showIsolated}
          isolatedCount={page.graphDataStable.isolatedCount}
          onToggleIsolated={page.toggleIsolated}
          showLayoutToggle={renderer !== "2d"}
          layoutFlat={page.layoutFlat}
          onToggleLayout={page.toggleLayout}
          isFullscreen={page.isFullscreen}
          onZoomIn={page.handleZoomIn}
          onZoomOut={page.handleZoomOut}
          onFitView={page.handleFitView}
          onToggleFullscreen={page.handleFullscreenToggle}
        />
      ),
    }),
    [page, renderer],
  );

  const legendView = React.useMemo(
    () =>
      page.graphDataStable.nodes.length === 0
        ? null
        : {
            title: "Legend",
            icon: <Palette className="size-3.5 shrink-0" aria-hidden />,
            body: (
              <GraphLegendContent
                nodes={page.graphDataStable.nodes}
                links={page.graphDataStable.links}
              />
            ),
          },
    [page.graphDataStable.nodes, page.graphDataStable.links],
  );

  useShellView("graphControls", controlsView);
  useShellView("graphLegend", legendView);
}

function useGraphShellViews(
  page: GraphPageModel,
  renderer: GraphSearchParams["renderer"],
  handleNodeClick: (node: GraphNode) => void,
) {
  useGraphPrimaryViews(page, renderer);

  const inspectorView = React.useMemo(
    () => ({
      title: "Node inspector",
      icon: <Info className="size-3.5 shrink-0" aria-hidden />,
      body: (
        <NodeDetailPanel
          selectedNode={page.selectedNode}
          links={page.graphDataStable.links}
          focusedNodeId={page.focusNodeId}
          onNeighborClick={handleNodeClick}
          onFocus={page.handleFocus}
        />
      ),
    }),
    [
      page.selectedNode,
      page.graphDataStable.links,
      page.focusNodeId,
      handleNodeClick,
      page.handleFocus,
    ],
  );

  useShellView("graphInspector", inspectorView);
}

export function GraphPage({
  initialGraphData,
  search,
  updateSearch,
}: GraphPageProps) {
  const { isMobile } = useSidebar();
  const { openSecondary } = useShellPanels();
  const page = useGraphPage(initialGraphData, search, updateSearch);

  const { handleNodeClick: selectNode } = page;
  const handleNodeClick = React.useCallback(
    (node: GraphNode) => {
      selectNode(node);
      if (!isMobile) openSecondary();
    },
    [selectNode, isMobile, openSecondary],
  );

  useGraphShellViews(page, search.renderer, handleNodeClick);

  return (
    <div className="flex h-full flex-col">
      {isMobile && (
        <div className="border-b border-border/50 p-3">
          <GraphToolbar
            nodeSearch={page.nodeSearch}
            onNodeSearchChange={page.setNodeSearch}
          />
        </div>
      )}
      {/* fullscreenRef goes native-fullscreen with the HUD overlays in
            tow; no CSS takeover needed, so Esc can never strand layout. */}
      <GraphStage
        page={page}
        search={search}
        initialGraphData={initialGraphData}
        isMobile={isMobile}
        onNodeClick={handleNodeClick}
      />
      {isMobile && (
        <NodeDetailSheet
          open={page.isDetailOpen}
          onOpenChange={page.setIsDetailOpen}
          selectedNode={page.selectedNode}
          links={page.graphDataStable.links}
          focusedNodeId={page.focusNodeId}
          onNeighborClick={page.handleNodeClick}
          onFocus={page.handleFocus}
        />
      )}
    </div>
  );
}
