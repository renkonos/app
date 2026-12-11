import {
  buttonVariants,
  cn,
  Separator,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@renkonos/ui";
import {
  Box,
  Expand,
  type LucideIcon,
  Maximize2,
  Minimize2,
  Square,
  Unlink,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { ReactNode } from "react";

type GraphHudControlsProps = {
  isFullscreen: boolean;
  showIsolated: boolean;
  isolatedCount: number;
  /** WebGPU only — layout modes don't apply to the 2D canvas. */
  showLayoutToggle: boolean;
  /** True when flat 2.5D is active; false = free 3D. */
  layoutFlat: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
  onToggleIsolated: () => void;
  onToggleLayout: () => void;
  onToggleFullscreen: () => void;
};

type HudIconButtonProps = {
  label: string;
  tooltip: ReactNode;
  onClick: () => void;
  icon: LucideIcon;
  pressed?: boolean;
};

const HudIconButton = ({
  label,
  tooltip,
  onClick,
  icon: Icon,
  pressed = false,
}: HudIconButtonProps) => (
  <Tooltip>
    <TooltipTrigger
      className={cn(
        buttonVariants({
          variant: pressed ? "secondary" : "ghost",
          size: "icon",
        }),
        "h-8 w-8",
      )}
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed || undefined}
    >
      <Icon className="size-4" aria-hidden />
    </TooltipTrigger>
    <TooltipContent side="left">{tooltip}</TooltipContent>
  </Tooltip>
);

export const GraphHudControls = ({
  isFullscreen,
  showIsolated,
  isolatedCount,
  showLayoutToggle,
  layoutFlat,
  onZoomIn,
  onZoomOut,
  onFitView,
  onToggleIsolated,
  onToggleLayout,
  onToggleFullscreen,
}: GraphHudControlsProps) => (
  <div className="absolute top-4 right-4 z-10 flex flex-col gap-2 rounded-lg border border-border/50 bg-background/80 p-1.5 shadow-sm backdrop-blur-md">
    <HudIconButton
      label="Zoom in"
      tooltip="Zoom In"
      onClick={onZoomIn}
      icon={ZoomIn}
    />
    <HudIconButton
      label="Zoom out"
      tooltip="Zoom Out"
      onClick={onZoomOut}
      icon={ZoomOut}
    />
    <HudIconButton
      label="Fit graph to view"
      tooltip="Fit View"
      onClick={onFitView}
      icon={Expand}
    />
    {isolatedCount > 0 && (
      <HudIconButton
        label={
          showIsolated
            ? "Hide entities outside the main graph"
            : "Show entities outside the main graph"
        }
        tooltip={`${showIsolated ? "Hide" : "Show"} ${isolatedCount} outside main graph`}
        onClick={onToggleIsolated}
        icon={Unlink}
        pressed={showIsolated}
      />
    )}
    {showLayoutToggle && (
      <HudIconButton
        label={layoutFlat ? "Switch to 3D layout" : "Switch to 2.5D layout"}
        tooltip={
          layoutFlat
            ? "2.5D layout — switch to 3D"
            : "3D layout — switch to 2.5D"
        }
        onClick={onToggleLayout}
        icon={layoutFlat ? Square : Box}
        pressed={layoutFlat}
      />
    )}
    <Separator className="my-1" />
    <HudIconButton
      label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
      tooltip="Toggle Fullscreen"
      onClick={onToggleFullscreen}
      icon={isFullscreen ? Minimize2 : Maximize2}
    />
  </div>
);
