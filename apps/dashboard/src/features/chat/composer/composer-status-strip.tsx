import type { ArtifactReference } from "@renkonos/core";
import { Button, cn, RenkonSpinner, TextShimmerLoader } from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { ChevronRight, FileText } from "lucide-react";
import { useState } from "react";

type ComposerStatusStripProps = {
  workspaceId: string;
  isBusy: boolean;
  sources: ArtifactReference[];
  onStop: () => void;
};

/**
 * Mid-card status rows (Cursor-style): active generation + referenced sources
 * with an expandable review list. Renders nothing when idle and source-free.
 */
export function ComposerStatusStrip({
  workspaceId,
  isBusy,
  sources,
  onStop,
}: ComposerStatusStripProps) {
  const [sourcesOpen, setSourcesOpen] = useState(false);
  if (!isBusy && sources.length === 0) return null;

  return (
    <div className="border-b border-border/50">
      {isBusy ? (
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="flex min-w-0 items-center gap-2 text-[12px] text-muted-foreground">
            <RenkonSpinner className="size-3.5 shrink-0 text-status-active" />
            <TextShimmerLoader
              text="Working…"
              size="sm"
              className="min-w-0 truncate text-[12px]"
            />
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onStop}
            className="h-7 px-2 font-mono text-[11px] uppercase tracking-widest text-muted-foreground"
          >
            Stop ^C
          </Button>
        </div>
      ) : null}

      {sources.length > 0 ? (
        <div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <button
              type="button"
              onClick={() => setSourcesOpen((v) => !v)}
              className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground transition-colors hover:text-foreground"
              aria-expanded={sourcesOpen}
            >
              <ChevronRight
                className={cn(
                  "size-3.5 shrink-0 transition-transform",
                  sourcesOpen && "rotate-90",
                )}
              />
              <FileText className="size-3.5 shrink-0 opacity-70" />
              <span>
                {sources.length} {sources.length === 1 ? "Source" : "Sources"}
              </span>
            </button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setSourcesOpen(true)}
              className="h-7 rounded-md px-2.5 text-[12px] font-medium"
            >
              Review
            </Button>
          </div>
          {sourcesOpen ? (
            <ul className="max-h-36 space-y-0.5 overflow-y-auto border-t border-border/40 px-3 py-2">
              {sources.map((ref) => (
                <li key={ref.artifactId}>
                  <Link
                    to="/w/$workspaceId/artifacts/$artifactId"
                    params={{
                      workspaceId,
                      artifactId: ref.artifactId,
                    }}
                    className="block truncate rounded-sm px-1 py-1 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
                  >
                    {ref.title}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
