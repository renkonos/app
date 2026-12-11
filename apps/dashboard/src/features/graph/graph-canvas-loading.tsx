import { RenkonSpinner } from "@renkonos/ui";

type GraphCanvasLoadingProps = {
  label: string;
};

/**
 * Full-canvas pending state while the force/WebGPU renderer boots.
 * Absolute + opaque so it sits above the canvas and HTML label layer
 * (positioned siblings paint over in-flow content otherwise).
 */
export const GraphCanvasLoading = ({ label }: GraphCanvasLoadingProps) => (
  <div
    className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-card text-sm text-muted-foreground"
    role="status"
    aria-live="polite"
  >
    <RenkonSpinner className="size-8" aria-hidden />
    <span>{label}</span>
  </div>
);
