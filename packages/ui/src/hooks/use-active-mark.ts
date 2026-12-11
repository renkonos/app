import { type RefObject, useEffect, useRef } from "react";

function followTransitions(
  box: HTMLElement,
  own: () => Element | null,
  place: () => void,
) {
  const state = { running: 0, frame: 0 };
  const follow = () => {
    place();
    state.frame = state.running > 0 ? requestAnimationFrame(follow) : 0;
  };
  const started = (event: Event) => {
    if (event.target === own()) return;
    state.running += 1;
    if (!state.frame) state.frame = requestAnimationFrame(follow);
  };
  const ended = (event: Event) => {
    if (event.target === own()) return;
    state.running = Math.max(0, state.running - 1);
    if (state.running === 0) place();
  };
  box.addEventListener("transitionrun", started);
  box.addEventListener("transitionend", ended);
  box.addEventListener("transitioncancel", ended);
  return () => {
    cancelAnimationFrame(state.frame);
    box.removeEventListener("transitionrun", started);
    box.removeEventListener("transitionend", ended);
    box.removeEventListener("transitioncancel", ended);
  };
}

function useFollowTransitions(
  host: RefObject<HTMLElement | null>,
  mark: RefObject<HTMLElement | null>,
  place: () => void,
) {
  const latest = useRef(place);
  useEffect(() => {
    latest.current = place;
  });
  useEffect(() => {
    const box = host.current;
    return box
      ? followTransitions(
          box,
          () => mark.current,
          () => latest.current(),
        )
      : undefined;
  }, [host, mark]);
}

/**
 * Gliding active indicator for a vertical list (e.g. `ActivityBar`).
 * Tracks the active item matching `selector` without triggering re-renders.
 */
export function useActiveMark<
  Host extends HTMLElement,
  Mark extends HTMLElement,
>(selector: string, inset = 0) {
  const host = useRef<Host>(null);
  const mark = useRef<Mark>(null);
  const placed = useRef(false);

  const place = () => {
    const box = host.current;
    const el = mark.current;
    if (!box || !el) return;
    const active = box.querySelector<HTMLElement>(selector);
    if (!active) {
      el.style.opacity = "0";
      return;
    }
    const at = active.getBoundingClientRect();
    const top =
      at.top - box.getBoundingClientRect().top + box.scrollTop + inset;
    if (!placed.current) el.style.transition = "none";
    el.style.opacity = "1";
    el.style.height = `${at.height - inset * 2}px`;
    el.style.transform = `translateY(${top}px)`;
    if (!placed.current) {
      void el.offsetHeight;
      el.style.transition = "";
      placed.current = true;
    }
  };

  useEffect(place);
  useFollowTransitions(host, mark, place);
  useEffect(() => {
    const box = host.current;
    if (!box) return;
    const watch = new ResizeObserver(place);
    watch.observe(box);
    box.addEventListener("scroll", place, { capture: true, passive: true });

    return () => {
      watch.disconnect();
      box.removeEventListener("scroll", place, { capture: true });
    };
  });

  return { host, mark } as const;
}
