"use client";

import tw from "@styled-cva/react";
import { Check, Copy, Expand, Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import mermaid from "mermaid";
import { useTheme } from "next-themes";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePanZoom } from "../hooks/use-pan-zoom";
import { copyToClipboard } from "../lib/clipboard";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export type MermaidDiagramProps = {
  code: string;
  className?: string;
};

const DASHBOARD_THEME_TO_MERMAID_THEME: Record<string, string> = {
  renkon: "dark",
  kuro: "dark",
  moss: "dark",
  bizen: "dark",
  recall: "dark",
  catppuccin: "dark",
  dracula: "dark",
  bamboo: "dark",
  solarized: "dark",
  "tokyo-night": "dark",
};

const StyledContainer = tw.div`
  group/mermaid relative my-4 flex flex-col rounded-xl
  border border-border/60 bg-card text-card-foreground p-4 overflow-hidden
`;

type ToolbarButtonProps = {
  label: string;
  tooltip: string;
  onClick: () => void;
  icon: typeof ZoomIn;
};

const ToolbarButton = ({
  label,
  tooltip,
  onClick,
  icon: Icon,
}: ToolbarButtonProps) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onClick}
          aria-label={label}
        >
          <Icon className="size-4" />
        </Button>
      }
    />
    <TooltipContent side="bottom">{tooltip}</TooltipContent>
  </Tooltip>
);

/**
 * Pan/zoom viewer for the expanded diagram, auto-fit to the dialog on open
 * — the same "zoomToFit on load, then let the user drive" pattern as the
 * graph page's fit-view control, applied to a static SVG instead of a
 * force-graph camera.
 */
type ExpandedDiagramProps = { svg: string };

type DiagramToolbarProps = {
  scale: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
};

const DiagramToolbar = ({
  scale,
  onZoomIn,
  onZoomOut,
  onFitView,
}: DiagramToolbarProps) => (
  <div className="flex items-center gap-1 rounded-lg border border-border/50 bg-background/80 p-1">
    <ToolbarButton
      label="Zoom out"
      tooltip="Zoom Out"
      onClick={onZoomOut}
      icon={ZoomOut}
    />
    <span className="w-10 select-none text-center text-xs tabular-nums text-muted-foreground">
      {Math.round(scale * 100)}%
    </span>
    <ToolbarButton
      label="Zoom in"
      tooltip="Zoom In"
      onClick={onZoomIn}
      icon={ZoomIn}
    />
    <ToolbarButton
      label="Fit diagram to view"
      tooltip="Fit View"
      onClick={onFitView}
      icon={Expand}
    />
  </div>
);

function ExpandedDiagram({ svg }: ExpandedDiagramProps) {
  const viewportRef = useRef<HTMLDivElement>(null);

  // The SVG mermaid emits carries its true pixel size in `viewBox` (and is
  // styled `max-width` rather than given a fixed size) — read it straight
  // out of the markup instead of measuring post-render layout, which would
  // be at the mercy of whatever CSS happens to be clamping the element.
  const contentSize = useMemo(() => parseViewBoxSize(svg), [svg]);

  const {
    transform,
    isPanning,
    fitToViewport,
    zoomIn,
    zoomOut,
    handleWheel,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    handleKeyDown,
  } = usePanZoom({ viewportRef, contentSize, resetKey: svg });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between pr-10">
        <DialogTitle className="text-sm font-medium text-muted-foreground">
          Diagram
        </DialogTitle>
        <DiagramToolbar
          scale={transform.scale}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
          onFitView={fitToViewport}
        />
      </div>

      <div
        ref={viewportRef}
        role="application"
        aria-roledescription="diagram viewer"
        aria-label="Expanded diagram. Drag to pan, scroll to zoom, arrow keys to pan, plus/minus to zoom, 0 to fit."
        // biome-ignore lint/a11y/noNoninteractiveTabindex: pan/zoom canvas needs keyboard focus for arrow-key/+/-/0 shortcuts
        tabIndex={0}
        className="relative h-[75vh] w-[85vw] max-w-[1400px] touch-none overflow-hidden rounded-lg bg-muted/20 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ cursor: isPanning ? "grabbing" : "grab" }}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onDoubleClick={fitToViewport}
        onKeyDown={handleKeyDown}
      >
        <div
          className="absolute left-0 top-0 origin-top-left [&_svg]:h-full! [&_svg]:max-w-none! [&_svg]:w-full!"
          style={{
            // Mermaid emits `width="100%"` with no `height` attribute, so a
            // shrink-to-fit (auto-width) container can't resolve the SVG's
            // percentage width — it collapses to 0x0. Give the wrapper the
            // diagram's true pixel size (from `contentSize`) so the SVG has
            // a concrete containing block to fill.
            width: contentSize?.width,
            height: contentSize?.height,
            transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
          }}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: mermaid outputs sanitized SVG
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
    </div>
  );
}

type ViewBoxSize = { width: number; height: number };

/** Reads `viewBox="x y width height"` off the root `<svg…>` tag mermaid emits. */
function parseViewBoxSize(svg: string): ViewBoxSize | null {
  const match = svg.match(/viewBox="[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)"/);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? { width, height } : null;
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: component wraps full mermaid render loop and dialog trigger
export function MermaidDiagram({ code, className }: MermaidDiagramProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [svgContent, setSvgContent] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const rawId = useId();
  const diagramId = `mermaid-${rawId.replace(/:/g, "")}`;
  const { theme: dashboardTheme } = useTheme();

  const mermaidTheme =
    DASHBOARD_THEME_TO_MERMAID_THEME[dashboardTheme ?? ""] ?? "dark";

  useEffect(() => {
    let isCancelled = false;

    async function renderDiagram() {
      if (!code.trim()) return;

      try {
        mermaid.initialize({
          startOnLoad: false,
          theme: mermaidTheme as "dark" | "default" | "forest" | "neutral",
          securityLevel: "loose",
          fontFamily: "var(--font-sans, sans-serif)",
        });

        const { svg } = await mermaid.render(diagramId, code.trim());
        if (!isCancelled) {
          setSvgContent(svg);
          setError(null);
        }
      } catch (err) {
        if (!isCancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to render diagram",
          );
        }
      }
    }

    renderDiagram();

    return () => {
      isCancelled = true;
    };
  }, [code, diagramId, mermaidTheme]);

  const handleCopy = useCallback(async () => {
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }, [code]);

  if (error) {
    return (
      <div className="my-4 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive font-mono overflow-x-auto">
        <div className="font-semibold mb-1">Mermaid Syntax Error</div>
        <pre className="text-xs whitespace-pre-wrap">{error}</pre>
        <pre className="mt-2 text-xs opacity-80 whitespace-pre-wrap bg-background/50 p-2 rounded">
          {code}
        </pre>
      </div>
    );
  }

  return (
    <StyledContainer className={className} ref={containerRef}>
      <div className="absolute right-2 top-2 z-10 flex items-center gap-1 opacity-0 transition-opacity group-hover/mermaid:opacity-100 focus-within:opacity-100">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={handleCopy}
                aria-label="Copy Mermaid code"
              >
                {copied ? (
                  <Check className="size-3.5 text-green-500" />
                ) : (
                  <Copy className="size-3.5" />
                )}
              </Button>
            }
          />
          <TooltipContent side="bottom">
            {copied ? "Copied!" : "Copy source"}
          </TooltipContent>
        </Tooltip>

        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
          <DialogTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Expand diagram"
              >
                <Maximize2 className="size-3.5" />
              </Button>
            }
          />
          <DialogContent className="max-w-none sm:max-w-none w-fit p-4">
            {svgContent && <ExpandedDiagram svg={svgContent} />}
          </DialogContent>
        </Dialog>
      </div>

      <div
        className="flex justify-center items-center w-full overflow-x-auto p-2 [&_svg]:max-w-full [&_svg]:h-auto"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: mermaid outputs sanitized SVG
        dangerouslySetInnerHTML={{ __html: svgContent }}
      />
    </StyledContainer>
  );
}
