import { cn } from "@renkonos/ui";
import { useRouteProgress } from "~/hooks/use-route-progress";

/**
 * Navigation progress line pinned to the top of the viewport. nprogress
 * behaviour (banded random trickle, peg at the leading edge), dialled down for
 * app chrome: 1px hairline, translucent accent, eased steps, faint bloom.
 *
 * Like nprogress, the bar is full-width and slid in from the left rather than
 * scaled, so the peg keeps its shape and the viewport does the clipping.
 *
 * Decorative — the pending route's own skeletons carry the accessible signal,
 * so this stays `aria-hidden` rather than shouting a bogus percentage.
 */
export const RouteProgressBar = () => {
  const { progress, visible } = useRouteProgress();

  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none fixed inset-x-0 top-0 z-50 h-px bg-primary/70",
        // Softened off nprogress' 200ms linear — eases out so steps don't snap.
        "transition-[transform,opacity] duration-300 ease-out",
        visible ? "opacity-100" : "opacity-0",
      )}
      style={{ transform: `translateX(${(progress - 1) * 100}%)` }}
    >
      {/* Peg — faint bloom off the leading edge, no hard glow. */}
      <span className="absolute top-0 right-0 h-full w-16 rotate-1 shadow-[0_0_6px_1px] shadow-primary/30" />
    </div>
  );
};
