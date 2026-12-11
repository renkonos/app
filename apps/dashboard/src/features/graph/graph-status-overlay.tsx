type GraphStatusOverlayProps = {
  nodeCount: number;
  linkCount: number;
  truncated?: boolean;
  totalEntities?: number;
};

export const GraphStatusOverlay = ({
  nodeCount,
  linkCount,
  truncated = false,
  totalEntities,
}: GraphStatusOverlayProps) => {
  const showingSubset =
    truncated && typeof totalEntities === "number" && totalEntities > nodeCount;

  return (
    <div className="pointer-events-none absolute top-4 left-4 z-10">
      <div className="surface-overlay flex flex-col gap-1 rounded-sm p-3">
        <span className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
          {showingSubset ? "Neighborhood" : "Graph loaded"}
        </span>
        <span className="font-mono text-xs text-foreground">
          {showingSubset
            ? `${nodeCount} of ${totalEntities} entities · ${linkCount} links`
            : `${nodeCount} nodes · ${linkCount} links`}
        </span>
        {truncated && !showingSubset && (
          <span className="font-mono text-[11px] text-muted-foreground">
            Truncated view
          </span>
        )}
      </div>
    </div>
  );
};
