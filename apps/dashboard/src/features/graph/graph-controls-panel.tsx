import {
  Button,
  ButtonGroup,
  Input,
  MetaLabel,
  SegmentedControl,
  type SegmentedControlOption,
  Switch,
} from "@renkonos/ui";
import {
  Maximize2,
  Minimize2,
  ScanSearch,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { GraphNode } from "./types";

const HOP_OPTIONS: readonly SegmentedControlOption<"1" | "2" | "3">[] = [
  { value: "1", label: "1 hop" },
  { value: "2", label: "2 hops" },
  { value: "3", label: "3 hops" },
];

type CameraControlsProps = {
  readonly isFullscreen: boolean;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onFitView: () => void;
  readonly onToggleFullscreen: () => void;
};

const CameraControls = ({
  isFullscreen,
  onZoomIn,
  onZoomOut,
  onFitView,
  onToggleFullscreen,
}: CameraControlsProps) => (
  <div className="flex flex-col gap-1.5 border-t border-border/50 pt-3">
    <MetaLabel as="span">Camera</MetaLabel>
    <div className="grid grid-cols-2 gap-1.5">
      <ButtonGroup aria-label="Zoom" className="col-span-2 w-full">
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={onZoomIn}
          className="flex-1 gap-1.5"
        >
          <ZoomIn className="size-3.5" aria-hidden />
          Zoom in
        </Button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={onZoomOut}
          className="flex-1 gap-1.5"
        >
          <ZoomOut className="size-3.5" aria-hidden />
          Zoom out
        </Button>
      </ButtonGroup>
      <Button
        type="button"
        variant="outline"
        size="xs"
        onClick={onFitView}
        className="gap-1.5"
      >
        <ScanSearch className="size-3.5" aria-hidden />
        Fit view
      </Button>
      <Button
        type="button"
        variant="outline"
        size="xs"
        onClick={onToggleFullscreen}
        className="gap-1.5"
      >
        {isFullscreen ? (
          <Minimize2 className="size-3.5" aria-hidden />
        ) : (
          <Maximize2 className="size-3.5" aria-hidden />
        )}
        {isFullscreen ? "Exit" : "Fullscreen"}
      </Button>
    </div>
  </div>
);

type GraphControlsPanelProps = CameraControlsProps & {
  readonly nodeSearch: string;
  readonly onNodeSearchChange: (next: string) => void;
  readonly focusNodeId: string | null;
  readonly focusNode: GraphNode | null;
  readonly hops: number;
  readonly onHopsChange: (next: number) => void;
  readonly onClearFocus: () => void;
  readonly showIsolated: boolean;
  readonly isolatedCount: number;
  readonly onToggleIsolated: () => void;
  readonly layoutFlat: boolean;
  readonly onToggleLayout: () => void;
};

export function GraphControlsPanel({
  nodeSearch,
  onNodeSearchChange,
  focusNodeId,
  focusNode,
  hops,
  onHopsChange,
  onClearFocus,
  showIsolated,
  isolatedCount,
  onToggleIsolated,
  layoutFlat,
  onToggleLayout,
  ...camera
}: GraphControlsPanelProps) {
  const hopValue = (
    hops === 1 || hops === 2 || hops === 3 ? String(hops) : "1"
  ) as "1" | "2" | "3";

  return (
    <div className="flex flex-col gap-4 p-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="graph-panel-search">
          <MetaLabel as="span">Find node</MetaLabel>
        </label>
        <Input
          id="graph-panel-search"
          value={nodeSearch}
          onChange={(e) => onNodeSearchChange(e.target.value)}
          placeholder="Search entities…"
          className="h-8 text-xs"
        />
      </div>

      {focusNodeId && (
        <div className="flex flex-col gap-2 rounded-md border border-border/60 bg-muted/30 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <MetaLabel as="span">Focused neighborhood</MetaLabel>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={onClearFocus}
              aria-label="Clear focus"
            >
              <X className="size-3" />
            </Button>
          </div>
          <p className="truncate text-xs font-medium text-foreground">
            {focusNode?.name ?? focusNodeId}
          </p>
          <SegmentedControl
            label="Neighborhood hops"
            value={hopValue}
            options={HOP_OPTIONS}
            onChange={(v) => onHopsChange(Number(v))}
            showLabels
          />
        </div>
      )}

      <div className="flex flex-col gap-2.5 border-t border-border/50 pt-3">
        <div className="flex items-center justify-between gap-2 text-xs">
          <label
            htmlFor="graph-toggle-isolated"
            className="cursor-pointer text-muted-foreground"
          >
            Show isolated ({isolatedCount})
          </label>
          <Switch
            id="graph-toggle-isolated"
            checked={showIsolated}
            onCheckedChange={onToggleIsolated}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <label
            htmlFor="graph-toggle-flat"
            className="cursor-pointer text-muted-foreground"
          >
            Flat 2D layout
          </label>
          <Switch
            id="graph-toggle-flat"
            checked={layoutFlat}
            onCheckedChange={onToggleLayout}
          />
        </div>
      </div>

      <CameraControls {...camera} />
    </div>
  );
}
