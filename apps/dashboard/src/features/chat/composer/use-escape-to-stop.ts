import { type RefObject, useEffect } from "react";

/**
 * Escape stops the run while the composer, or nothing at all, has the focus.
 * An open menu or dialog keeps its own Escape: it holds the focus, or it has
 * already used the key. Lexical is no place for this, because its rich text
 * plugin answers Escape first.
 */
export function useEscapeToStop(
  composer: RefObject<HTMLElement | null>,
  isBusy: boolean,
  onStop: () => void,
) {
  useEffect(() => {
    if (!isBusy) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const { target } = event;
      const isOurs =
        target === document.body ||
        (target instanceof Node && composer.current?.contains(target));
      if (isOurs) onStop();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [composer, isBusy, onStop]);
}
