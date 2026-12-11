import { type MouseEvent, type PointerEvent, useRef } from "react";

/** A press that moves less than this is a click, not the start of a drag. */
export const SLOP = 4;

export type PressDrag = {
  readonly dx: number;
  readonly dy: number;
  readonly event: globalThis.PointerEvent;
};

export type PressDragOptions<State> = {
  readonly slop?: number;
  readonly start: (press: PointerEvent<HTMLElement>) => State;
  readonly move: (drag: PressDrag, state: State) => void;
  readonly end?: (dragged: boolean, state: State) => void;
};

export function usePressDrag<State>({
  slop = SLOP,
  start,
  move,
  end,
}: PressDragOptions<State>) {
  const dragged = useRef(false);

  const onPointerDown = (press: PointerEvent<HTMLElement>) => {
    if (press.button !== 0) return;
    const state = start(press);
    dragged.current = false;

    const own = (event: globalThis.PointerEvent) =>
      event.pointerId === press.pointerId;
    const onMove = (event: globalThis.PointerEvent) => {
      if (!own(event)) return;
      const dx = event.clientX - press.clientX;
      const dy = event.clientY - press.clientY;
      if (!dragged.current && Math.hypot(dx, dy) < slop) return;
      dragged.current = true;
      move({ dx, dy, event }, state);
    };
    const onEnd = (event: globalThis.PointerEvent) => {
      if (!own(event)) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      end?.(dragged.current, state);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  };

  const onClickCapture = (event: MouseEvent) => {
    if (!dragged.current) return;
    dragged.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  return { onPointerDown, onClickCapture } as const;
}
