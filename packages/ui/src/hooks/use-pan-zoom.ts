import type React from "react";
import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
export type PanZoomTransform = Point & { scale: number };

type PanOrigin = { pointerId: number; start: Point; origin: Point };

const MIN_SCALE = 0.1;
const MAX_SCALE = 8;
const WHEEL_ZOOM_SPEED = 0.0015;
const ZOOM_STEP = 1.25;
const KEYBOARD_PAN_STEP = 40;

type KeyAction =
  | "zoomIn"
  | "zoomOut"
  | "fit"
  | "panUp"
  | "panDown"
  | "panLeft"
  | "panRight";

const KEY_ACTIONS: Record<string, KeyAction> = {
  "+": "zoomIn",
  "=": "zoomIn",
  "-": "zoomOut",
  _: "zoomOut",
  "0": "fit",
  ArrowUp: "panUp",
  ArrowDown: "panDown",
  ArrowLeft: "panLeft",
  ArrowRight: "panRight",
};

const clampScale = (scale: number) =>
  Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

/**
 * Scale + offset that centers `content` inside `viewport` with `padding`px
 * of breathing room on every side, capped at 1:1 so a small diagram doesn't
 * get blown up past its native size just to fill the viewport.
 */
export function computeFitTransform(
  content: Size,
  viewport: Size,
  padding = 32,
): PanZoomTransform {
  if (content.width <= 0 || content.height <= 0) {
    return { x: 0, y: 0, scale: 1 };
  }

  const availableWidth = Math.max(viewport.width - padding * 2, 1);
  const availableHeight = Math.max(viewport.height - padding * 2, 1);
  const scale = clampScale(
    Math.min(
      availableWidth / content.width,
      availableHeight / content.height,
      1,
    ),
  );

  return {
    scale,
    x: (viewport.width - content.width * scale) / 2,
    y: (viewport.height - content.height * scale) / 2,
  };
}

type UsePanZoomOptions = {
  /** Clipping element the content is panned/zoomed within. */
  viewportRef: RefObject<HTMLElement | null>;
  /** Intrinsic (unscaled) size of the content, or null until known. */
  contentSize: Size | null;
  padding?: number;
  /** Re-fit whenever this value changes (e.g. dialog open, new diagram). */
  resetKey?: unknown;
};

/**
 * Drag-to-pan + wheel/button-to-zoom over a fixed-size viewport, mirroring
 * the graph page's fit-to-view affordance for content that has no built-in
 * camera (a rendered SVG rather than a WebGL/canvas scene).
 */
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: cohesive interaction state — splitting it fragments the pointer/wheel handlers from the state they share
export function usePanZoom({
  viewportRef,
  contentSize,
  padding = 32,
  resetKey,
}: UsePanZoomOptions) {
  const [transform, setTransform] = useState<PanZoomTransform>({
    x: 0,
    y: 0,
    scale: 1,
  });
  const [isPanning, setIsPanning] = useState(false);
  const panOrigin = useRef<PanOrigin | null>(null);

  const fitToViewport = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport || !contentSize) return;
    setTransform(
      computeFitTransform(
        contentSize,
        { width: viewport.clientWidth, height: viewport.clientHeight },
        padding,
      ),
    );
  }, [viewportRef, contentSize, padding]);

  // Auto-fit whenever the diagram (re)appears — mirrors the graph page's
  // zoomToFit on load rather than dumping the viewer at a raw 1:1 scale.
  // biome-ignore lint/correctness/useExhaustiveDependencies: resetKey is the trigger, not a value the effect reads
  useEffect(() => {
    fitToViewport();
  }, [fitToViewport, resetKey]);

  // Re-fit on viewport resize so e.g. a browser fullscreen toggle keeps the
  // diagram centered instead of leaving it pinned to the old dimensions.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(fitToViewport);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [viewportRef, fitToViewport]);

  const zoomBy = useCallback(
    (factor: number, origin?: Point) => {
      setTransform((prev) => {
        const scale = clampScale(prev.scale * factor);
        const viewport = viewportRef.current;
        const anchor =
          origin ??
          (viewport
            ? { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 }
            : { x: 0, y: 0 });
        // Keep the point under the anchor fixed on screen while scaling.
        const ratio = scale / prev.scale;
        return {
          scale,
          x: anchor.x - (anchor.x - prev.x) * ratio,
          y: anchor.y - (anchor.y - prev.y) * ratio,
        };
      });
    },
    [viewportRef],
  );

  const zoomIn = useCallback(() => zoomBy(ZOOM_STEP), [zoomBy]);
  const zoomOut = useCallback(() => zoomBy(1 / ZOOM_STEP), [zoomBy]);

  const panBy = useCallback((dx: number, dy: number) => {
    setTransform((prev) => ({ ...prev, x: prev.x + dx, y: prev.y + dy }));
  }, []);

  const handleWheel = useCallback(
    (event: React.WheelEvent<HTMLElement>) => {
      event.preventDefault();
      const viewport = viewportRef.current;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      const origin = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
      zoomBy(Math.exp(-event.deltaY * WHEEL_ZOOM_SPEED), origin);
    },
    [viewportRef, zoomBy],
  );

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      panOrigin.current = {
        pointerId: event.pointerId,
        start: { x: event.clientX, y: event.clientY },
        origin: { x: transform.x, y: transform.y },
      };
      setIsPanning(true);
    },
    [transform.x, transform.y],
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const pan = panOrigin.current;
      if (!pan || pan.pointerId !== event.pointerId) return;
      setTransform((prev) => ({
        ...prev,
        x: pan.origin.x + (event.clientX - pan.start.x),
        y: pan.origin.y + (event.clientY - pan.start.y),
      }));
    },
    [],
  );

  const endPan = useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (panOrigin.current?.pointerId !== event.pointerId) return;
    panOrigin.current = null;
    setIsPanning(false);
  }, []);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      const step = KEYBOARD_PAN_STEP;
      const action = KEY_ACTIONS[event.key];
      if (!action) return;
      event.preventDefault();
      switch (action) {
        case "zoomIn":
          return zoomIn();
        case "zoomOut":
          return zoomOut();
        case "fit":
          return fitToViewport();
        case "panUp":
          return panBy(0, step);
        case "panDown":
          return panBy(0, -step);
        case "panLeft":
          return panBy(step, 0);
        case "panRight":
          return panBy(-step, 0);
      }
    },
    [zoomIn, zoomOut, fitToViewport, panBy],
  );

  return {
    transform,
    isPanning,
    fitToViewport,
    zoomIn,
    zoomOut,
    panBy,
    handleWheel,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp: endPan,
    handlePointerCancel: endPan,
    handleKeyDown,
  };
}
