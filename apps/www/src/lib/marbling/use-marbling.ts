/**
 * Marbled-paint plate, ported from alanrsoares.me (`src/lib/marbling`).
 * Changes from the original: the stir pushes along the whole stroke (a thin
 * capsule, like a stylus through paint) rather than a point, and this hook
 * reads RenkonOS theme tokens and follows its light/dark switch.
 */
import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import type { Inks, Marbling, MarblingSettings, Rgb, Toward } from "./renderer";

/**
 * Plate inks as CSS colours over theme tokens. Kept quiet on purpose
 * (DESIGN.md: shizukesa) — stone tones with a faint clay band from the seal.
 */
const INK_SOURCES: Record<keyof Inks, string> = {
  paper: "var(--background)",
  ink: "color-mix(in oklch, var(--foreground) 28%, var(--background))",
  accent: "color-mix(in oklch, var(--foreground) 9%, var(--background))",
  marigold: "color-mix(in oklch, var(--maple-seal) 32%, var(--background))",
};

type InkProbe = {
  readonly el: HTMLElement;
  readonly ctx: CanvasRenderingContext2D;
};

const createProbe = (): InkProbe | null => {
  const ctx = document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const el = document.createElement("span");
  el.setAttribute("aria-hidden", "true");
  el.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;";
  document.body.append(el);
  return { el, ctx };
};

/** Resolves a CSS colour (tokens, color-mix, oklch) to sRGB via a 1px canvas. */
const resolveRgb = ({ el, ctx }: InkProbe, source: string): Rgb => {
  el.style.color = source;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = getComputedStyle(el).color;
  ctx.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255];
};

const readInks = (probe: InkProbe): Inks => ({
  paper: resolveRgb(probe, INK_SOURCES.paper),
  ink: resolveRgb(probe, INK_SOURCES.ink),
  accent: resolveRgb(probe, INK_SOURCES.accent),
  marigold: resolveRgb(probe, INK_SOURCES.marigold),
});

const inksKey = (inks: Inks): string =>
  Object.values(inks)
    .map((rgb) => rgb.join(","))
    .join("|");

/** Resolves when the main thread is idle (Safari has no requestIdleCallback). */
const whenIdle = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if ("requestIdleCallback" in window) {
      const id = requestIdleCallback(() => resolve(), { timeout: 2000 });
      signal.addEventListener("abort", () => cancelIdleCallback(id));
    } else {
      const id = setTimeout(resolve, 300);
      signal.addEventListener("abort", () => clearTimeout(id));
    }
  });

export type UseMarblingOptions = {
  readonly canvasRef: RefObject<HTMLCanvasElement | null>;
  readonly settings?: Partial<MarblingSettings>;
  /** Called after every printed frame with the plate's clock, seconds. */
  readonly onFrame?: (time: number) => void;
};

export type UseMarbling = {
  /** True once the paint is on the canvas; until then keep a still print. */
  readonly ready: boolean;
  /** Stir at a pointer position in client pixels. */
  readonly stir: (clientX: number, clientY: number) => void;
  readonly release: () => void;
  /** Knocks a ring loose at a plate position in uv; see `Marbling.pulse`. */
  readonly pulse: (
    x: number,
    y: number,
    strength: number,
    toward?: Toward,
  ) => void;
  /** Settles the rings in flight; see `Marbling.clear`. */
  readonly clear: () => void;
};

/**
 * Runs a marbled plate on a canvas sized by CSS. Loads the renderer lazily,
 * follows the colour mode, pauses off screen and in hidden tabs, and under
 * reduced motion prints one finished frame. Never ready without WebGL2.
 * `settings` is read once, on mount.
 */
export const useMarbling = ({
  canvasRef,
  settings,
  onFrame,
}: UseMarblingOptions): UseMarbling => {
  const marblingRef = useRef<Marbling | null>(null);
  const settingsRef = useRef(settings);
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const probe = createProbe();
    if (!canvas || !probe) return;

    const abort = new AbortController();
    let cleanup = () => {};

    const start = async () => {
      await whenIdle(abort.signal);
      if (abort.signal.aborted) return;
      const { createMarbling } = await import("./renderer");
      if (abort.signal.aborted || canvas.clientHeight === 0) return;
      let inks = readInks(probe);
      let marbling: Marbling;
      try {
        marbling = createMarbling(canvas, inks, {
          still: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          aspect: canvas.clientWidth / canvas.clientHeight,
          settings: settingsRef.current,
          onFrame: (time) => onFrameRef.current?.(time),
        });
      } catch {
        return; // the still print stays
      }
      marblingRef.current = marbling;
      const fit = () =>
        marbling.resize(
          canvas.clientWidth,
          canvas.clientHeight,
          window.devicePixelRatio,
        );
      fit();
      void marbling.warmed.then(() => {
        if (!abort.signal.aborted) setReady(true);
      });

      let visible = false;
      const sync = () => marbling.setRunning(visible && !document.hidden);
      const resize = new ResizeObserver(fit);
      resize.observe(canvas);
      const seen = new IntersectionObserver(([entry]) => {
        visible = entry?.isIntersecting ?? false;
        sync();
      });
      seen.observe(canvas);
      document.addEventListener("visibilitychange", sync);

      // The colour-mode switch flips classes on <html>; re-ink when it does.
      const reink = new MutationObserver(() => {
        const next = readInks(probe);
        if (inksKey(next) === inksKey(inks)) return;
        inks = next;
        marbling.setInks(next);
      });
      reink.observe(document.documentElement, { attributes: true });

      cleanup = () => {
        resize.disconnect();
        seen.disconnect();
        reink.disconnect();
        document.removeEventListener("visibilitychange", sync);
        marbling.dispose();
        marblingRef.current = null;
      };
    };
    void start();

    return () => {
      abort.abort();
      cleanup();
      probe.el.remove();
      setReady(false);
    };
  }, [canvasRef]);

  const stir = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      const marbling = marblingRef.current;
      if (!canvas || !marbling) return;
      const rect = canvas.getBoundingClientRect();
      marbling.stir(
        (clientX - rect.left) / rect.width,
        1 - (clientY - rect.top) / rect.height,
      );
    },
    [canvasRef],
  );
  const release = useCallback(() => marblingRef.current?.release(), []);
  const pulse = useCallback(
    (x: number, y: number, strength: number, toward?: Toward) =>
      marblingRef.current?.pulse(x, y, strength, toward),
    [],
  );

  const clear = useCallback(() => marblingRef.current?.clear(), []);

  return { ready, stir, release, pulse, clear };
};
