import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { GraphViewController, ViewportDimensions } from "./types";

function subscribeToFullscreen(onChange: () => void): () => void {
  document.addEventListener("fullscreenchange", onChange);
  return () => document.removeEventListener("fullscreenchange", onChange);
}

/**
 * Fullscreen is derived from the document, never tracked optimistically:
 * Esc, F11, or a rejected request all settle through `fullscreenchange`,
 * so the UI can't strand itself in a fullscreen layout it isn't in.
 */
const useIsFullscreen = (): boolean =>
  useSyncExternalStore(
    subscribeToFullscreen,
    () => document.fullscreenElement !== null,
    () => false,
  );

export function useGraphViewport() {
  const graphRef = useRef<GraphViewController | undefined>(undefined);
  const containerRef = useRef<HTMLDivElement>(null);
  /** Element sent fullscreen — wraps the canvas plus its HUD overlays. */
  const fullscreenRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState<ViewportDimensions>({
    width: 800,
    height: 600,
  });
  const isFullscreen = useIsFullscreen();

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateDimensions = () =>
      setDimensions({
        width: container.offsetWidth,
        height: container.offsetHeight,
      });

    updateDimensions();
    const observer = new ResizeObserver(updateDimensions);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const handleZoomIn = () => graphRef.current?.zoomIn();
  const handleZoomOut = () => graphRef.current?.zoomOut();
  const handleFitView = () => graphRef.current?.zoomToFit(1000, 50);

  const handleFullscreenToggle = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {
        // Already left fullscreen (or never entered); derived state is
        // correct either way.
      });
      return;
    }
    fullscreenRef.current?.requestFullscreen().catch(() => {
      // Request denied (permissions, user gesture rules); stay inline.
    });
  };

  return {
    graphRef,
    containerRef,
    fullscreenRef,
    dimensions,
    isFullscreen,
    handleZoomIn,
    handleZoomOut,
    handleFitView,
    handleFullscreenToggle,
  };
}
