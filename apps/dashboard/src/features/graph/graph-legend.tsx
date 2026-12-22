import { V } from "@authaz/vorpal-ts/fn";
import { cn } from "@renkonos/ui";
import { type ReactNode, useMemo } from "react";
import type { GraphLink, GraphNode } from "./types";

type GraphLegendProps = {
  nodes: GraphNode[];
  links?: GraphLink[];
};

type TypeEntry = { type: string; count: number; color: string };

const countOfEntry = (entry: TypeEntry): number => entry.count;

/**
 * Type swatches read straight off the rendered nodes so the legend can
 * never disagree with the canvas (colors are assigned upstream by the
 * frequency-ranked scale in decorateGraphData).
 */
const useTypeEntries = (nodes: GraphNode[]): TypeEntry[] =>
  useMemo(() => {
    const byType = new Map<string, TypeEntry>();
    for (const node of nodes) {
      const entry = byType.get(node.type);
      if (entry) entry.count += 1;
      else {
        byType.set(node.type, {
          type: node.type,
          count: 1,
          color: node.color,
        });
      }
    }
    return V.sortByDesc(countOfEntry, Array.from(byType.values()));
  }, [nodes]);

type EdgeClassRowProps = { label: string; count: number; dashClass: string };

/** Dashed swatch — both renderers draw these classes dashed (or fainter). */
const EdgeClassRow = ({ label, count, dashClass }: EdgeClassRowProps) => (
  <div className="flex items-center gap-2 text-xs">
    <span
      className={cn("h-px w-3 shrink-0 border-t border-dashed", dashClass)}
      aria-hidden
    />
    <span className="font-medium text-muted-foreground">{label}</span>
    <span className="font-mono text-muted-foreground tabular-nums">
      {count}
    </span>
  </div>
);

type ChannelRowProps = { mark: ReactNode; label: string };

const ChannelRow = ({ mark, label }: ChannelRowProps) => (
  <div className="flex items-center gap-2 text-xs text-muted-foreground">
    <span className="flex w-3 shrink-0 items-center justify-center" aria-hidden>
      {mark}
    </span>
    <span className="font-medium">{label}</span>
  </div>
);

export function GraphLegendContent({ nodes, links }: GraphLegendProps) {
  const types = useTypeEntries(nodes);

  const { inferredCount, formerCount } = useMemo(() => {
    let inferred = 0;
    let former = 0;
    for (const link of links ?? []) {
      if (link.former) former += 1;
      else if (link.inferred) inferred += 1;
    }
    return { inferredCount: inferred, formerCount: former };
  }, [links]);

  return types.length === 0 ? (
    <p className="p-3 text-xs text-muted-foreground">No nodes in view.</p>
  ) : (
    <div className="flex flex-col gap-2 p-3">
      <div className="flex flex-col gap-1">
        {types.map((entry) => (
          <div key={entry.type} className="flex items-center gap-2 text-xs">
            <span
              className="size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: entry.color }}
            />
            <span className="truncate font-medium text-foreground">
              {entry.type}
            </span>
            <span className="ml-auto font-mono text-muted-foreground tabular-nums">
              {entry.count}
            </span>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-1 border-t border-border/50 pt-2">
        <ChannelRow
          mark={
            <span className="flex items-end gap-0.5">
              <span className="size-1 rounded-full bg-muted-foreground" />
              <span className="size-1.5 rounded-full bg-muted-foreground" />
              <span className="size-2 rounded-full bg-muted-foreground" />
            </span>
          }
          label="Size = degree"
        />
        <ChannelRow
          mark={<span className="h-0.5 w-3 bg-foreground/70" />}
          label="Thickness = weight"
        />
        <ChannelRow
          mark={<span className="h-px w-3 bg-muted-foreground/50" />}
          label="Fade = low confidence"
        />
        {inferredCount > 0 && (
          <EdgeClassRow
            label="Inferred"
            count={inferredCount}
            dashClass="border-primary/70"
          />
        )}
        {formerCount > 0 && (
          <EdgeClassRow
            label="Former"
            count={formerCount}
            dashClass="border-muted-foreground/60"
          />
        )}
      </div>
    </div>
  );
}

/**
 * Bottom-left chip: entity type swatches, edge-class rows, and the
 * quantitative channels (degree→size, weight→thickness, confidence→fade)
 * so operators can decode the topology without reading source.
 */
export function GraphLegend({ nodes, links }: GraphLegendProps) {
  const types = useTypeEntries(nodes);

  const { inferredCount, formerCount } = useMemo(() => {
    let inferred = 0;
    let former = 0;
    for (const link of links ?? []) {
      if (link.former) former += 1;
      else if (link.inferred) inferred += 1;
    }
    return { inferredCount: inferred, formerCount: former };
  }, [links]);

  return types.length === 0 ? null : (
    <div className="absolute bottom-4 left-4 z-10 pointer-events-none">
      <div className="flex flex-col gap-1.5 p-3 bg-background/80 backdrop-blur-md rounded-lg border border-border/50 shadow-sm">
        <span className="text-[11px] font-mono uppercase tracking-widest text-muted-foreground">
          Legend
        </span>
        <div className="flex flex-col gap-1">
          {types.map((entry) => (
            <div key={entry.type} className="flex items-center gap-2 text-xs">
              <span
                className="size-2.5 rounded-full shrink-0"
                style={{ backgroundColor: entry.color }}
              />
              <span className="font-medium text-foreground">{entry.type}</span>
              <span className="font-mono text-muted-foreground tabular-nums">
                {entry.count}
              </span>
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-1 border-t border-border/50 pt-1.5 mt-0.5">
          <ChannelRow
            mark={
              <span className="flex items-end gap-0.5">
                <span className="size-1 rounded-full bg-muted-foreground" />
                <span className="size-1.5 rounded-full bg-muted-foreground" />
                <span className="size-2 rounded-full bg-muted-foreground" />
              </span>
            }
            label="Size = degree"
          />
          <ChannelRow
            mark={<span className="h-0.5 w-3 bg-foreground/70" />}
            label="Thickness = weight"
          />
          <ChannelRow
            mark={<span className="h-px w-3 bg-muted-foreground/50" />}
            label="Fade = low confidence"
          />
        </div>
        {(inferredCount > 0 || formerCount > 0) && (
          <div className="flex flex-col gap-1 border-t border-border/50 pt-1.5 mt-0.5">
            {inferredCount > 0 && (
              <EdgeClassRow
                label="Inferred"
                count={inferredCount}
                dashClass="border-foreground/50"
              />
            )}
            {formerCount > 0 && (
              <EdgeClassRow
                label="Former"
                count={formerCount}
                dashClass="border-muted-foreground"
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
