import { type RefObject, useEffect, useRef, useState } from "react";
import type { ForceGraphMethods } from "react-force-graph-2d";
import {
  clearGraphCanvasColorCache,
  drawGraphNodeCanvas,
  graphNodeRadius,
  resolveGraphCanvasColor,
} from "./draw-graph-node-canvas";
import { GraphCanvasLoading } from "./graph-canvas-loading";
import { GraphEmptyState } from "./graph-empty-state";
import type {
  GraphForceGraphData,
  GraphLink,
  GraphNode,
  GraphViewController,
  ViewportDimensions,
} from "./types";
import { useDocumentAppearanceKey } from "./use-document-appearance-key";

type GraphForceCanvasProps = {
  graphRef: RefObject<GraphViewController | undefined>;
  containerRef: RefObject<HTMLDivElement | null>;
  dimensions: ViewportDimensions;
  graphDataStable: GraphForceGraphData;
  initialNodeCount: number;
  selectedNodeId: string | null;
  matchedIds: Set<string>;
  onNodeClick: (node: GraphNode) => void;
  onEngineStop: () => void;
};

type ForceGraph2DMethods = ForceGraphMethods<GraphNode, GraphLink>;

/**
 * Adapts the force-graph imperative API onto the renderer-agnostic
 * controller the page chrome drives (zoom levels preserved from the
 * pre-refactor HUD handlers).
 */
const makeForceGraphController = (
  fgRef: RefObject<ForceGraph2DMethods | undefined>,
): GraphViewController => ({
  zoomIn: () => fgRef.current?.zoom(4, 1000),
  zoomOut: () => fgRef.current?.zoom(0.5, 1000),
  zoomToFit: (ms = 1000, padding = 50) =>
    void fgRef.current?.zoomToFit(ms, padding),
  centerOnNode: (node, ms = 1000) => {
    fgRef.current?.centerAt(node.x ?? 0, node.y ?? 0, ms);
    fgRef.current?.zoom(3, ms);
  },
  resumeAnimation: () => fgRef.current?.resumeAnimation(),
});

/** Publishes the controller for the lifetime of the canvas. */
function useForceGraphController(
  graphRef: RefObject<GraphViewController | undefined>,
  fgRef: RefObject<ForceGraph2DMethods | undefined>,
) {
  useEffect(() => {
    graphRef.current = makeForceGraphController(fgRef);
    return () => {
      graphRef.current = undefined;
    };
  }, [graphRef, fgRef]);
}

type ForceGraph2DComponent = typeof import("react-force-graph-2d").default;

function useForceGraph2D(): ForceGraph2DComponent | null {
  const [forceGraph2D, setForceGraph2D] =
    useState<ForceGraph2DComponent | null>(null);

  useEffect(() => {
    let canceled = false;
    void import("react-force-graph-2d").then((mod) => {
      if (!canceled) {
        setForceGraph2D(() => mod.default);
      }
    });
    return () => {
      canceled = true;
    };
  }, []);

  return forceGraph2D;
}

/**
 * Appearance switches (palette family × color mode) must not remount the
 * canvas (that would discard the simulation); instead the resolved-color
 * cache is busted and the running render loop repaints with freshly
 * resolved CSS variables. Key off the live document attributes — color
 * mode mutates `.dark` outside React render.
 */
function useThemeRepaint(
  graphRef: RefObject<GraphViewController | undefined>,
  appearanceKey: string,
) {
  useEffect(() => {
    // Read appearanceKey so the effect re-runs when document theme attrs change.
    void appearanceKey;
    clearGraphCanvasColorCache();
    graphRef.current?.resumeAnimation();
  }, [appearanceKey, graphRef]);
}

function paintGraphNodePointerArea(
  node: GraphNode,
  paintColor: string,
  ctx: CanvasRenderingContext2D,
): void {
  const x = node.x ?? 0;
  const y = node.y ?? 0;
  ctx.fillStyle = paintColor;
  ctx.beginPath();
  ctx.arc(x, y, graphNodeRadius(node) + 4, 0, 2 * Math.PI, false);
  ctx.fill();
}

export function GraphForceCanvas({
  graphRef,
  containerRef,
  dimensions,
  graphDataStable,
  initialNodeCount,
  selectedNodeId,
  matchedIds,
  onNodeClick,
  onEngineStop,
}: GraphForceCanvasProps) {
  const appearanceKey = useDocumentAppearanceKey();
  const ForceGraph2D = useForceGraph2D();
  const hasNodes = initialNodeCount > 0;
  const fgRef = useRef<ForceGraph2DMethods | undefined>(undefined);
  useForceGraphController(graphRef, fgRef);
  useThemeRepaint(graphRef, appearanceKey);

  return (
    <div ref={containerRef} className="w-full h-full bg-card relative">
      <div className="absolute inset-0 console-grid opacity-[0.05] pointer-events-none" />

      {!hasNodes && <GraphEmptyState />}
      {hasNodes && !ForceGraph2D && (
        <GraphCanvasLoading label="Loading graph canvas…" />
      )}
      {hasNodes && ForceGraph2D && (
        <ForceGraph2D
          ref={fgRef}
          graphData={graphDataStable}
          width={dimensions.width}
          height={dimensions.height}
          nodeLabel="name"
          nodeRelSize={4}
          // Former (expired) edges mute to muted-foreground so they recede
          // behind currently-valid relations.
          linkColor={(link: GraphLink) =>
            resolveGraphCanvasColor(
              link.former ? "var(--muted-foreground)" : "var(--border)",
            )
          }
          // Thickness tracks the feedback-learned weight (baseline 1 →
          // 1px); unweighted edges fall back to the baseline.
          linkWidth={(link: GraphLink) => link.weight ?? 1}
          // Dashed edges: former facts get tight dashes, inferred
          // (CO_OCCURS) get wider dashes; both distinguish from solid
          // currently-valid extracted relations.
          linkLineDash={(link: GraphLink) =>
            link.former ? [2, 2] : link.inferred ? [4, 3] : null
          }
          // No flow particles on inferred or former edges — particles read
          // as "live" association; reserve them for current extracted edges.
          linkDirectionalParticles={(link: GraphLink) =>
            link.inferred || link.former ? 0 : 2
          }
          linkDirectionalParticleWidth={2}
          linkDirectionalParticleSpeed={0.005}
          backgroundColor="transparent"
          onNodeClick={onNodeClick}
          cooldownTicks={100}
          d3VelocityDecay={0.3}
          onEngineStop={onEngineStop}
          nodeCanvasObject={(
            node: GraphNode,
            ctx: CanvasRenderingContext2D,
            globalScale: number,
          ) =>
            drawGraphNodeCanvas(node, ctx, globalScale, {
              selectedNodeId,
              matchedIds,
            })
          }
          nodePointerAreaPaint={paintGraphNodePointerArea}
        />
      )}
    </div>
  );
}
