import { Button } from "@renkonos/ui";
import { Crosshair, Minus, Plus, X } from "lucide-react";
import { MAX_HOPS, MIN_HOPS } from "./graph-search-params";
import type { GraphNode } from "./types";

type GraphFocusChipProps = {
  /** The focus id from the URL — may not resolve to a loaded node. */
  focusNodeId: string | null;
  /** The resolved node, when the id exists in the current graph. */
  focusNode: GraphNode | null;
  hops: number;
  onHopsChange: (hops: number) => void;
  onClear: () => void;
};

/**
 * Top-right pill shown whenever a focus id is set — even when the id
 * doesn't resolve (stale URL after a workspace switch), so the clear
 * affordance always exists. Lets the user change hop depth in-place
 * and clear focus without going back through the detail sheet. Hop
 * range capped at 4 because BFS past that on a connected graph usually
 * pulls in everything anyway.
 */
export const GraphFocusChip = ({
  focusNodeId,
  focusNode,
  hops,
  onHopsChange,
  onClear,
}: GraphFocusChipProps) =>
  !focusNodeId ? null : (
    <div className="absolute top-4 right-18 z-10 max-md:top-26 max-md:left-4">
      <div className="flex w-fit max-w-full items-center gap-2 rounded-lg border border-primary/40 bg-background/80 p-2 pl-3 shadow-sm backdrop-blur-md">
        <Crosshair className="size-3.5 text-primary shrink-0" aria-hidden />
        <div className="flex min-w-0 max-w-[180px] flex-col">
          <span className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground leading-none">
            Focused
          </span>
          <span className="text-xs font-medium text-foreground truncate">
            {focusNode?.name ?? focusNodeId}
          </span>
        </div>
        <div className="ml-1 flex items-center gap-1 border-l border-border/40 pl-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            onClick={() => onHopsChange(Math.max(MIN_HOPS, hops - 1))}
            disabled={hops <= MIN_HOPS}
            aria-label="Decrease hop depth"
          >
            <Minus className="size-3" aria-hidden />
          </Button>
          <span className="font-mono text-xs tabular-nums w-10 text-center">
            {hops}-hop
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            onClick={() => onHopsChange(Math.min(MAX_HOPS, hops + 1))}
            disabled={hops >= MAX_HOPS}
            aria-label="Increase hop depth"
          >
            <Plus className="size-3" aria-hidden />
          </Button>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-6"
          onClick={onClear}
          aria-label="Clear focus"
        >
          <X className="size-3" aria-hidden />
        </Button>
      </div>
    </div>
  );
