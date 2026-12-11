import { Button } from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { Pause } from "lucide-react";
import {
  useActiveExtractions,
  useCancelExtraction,
} from "~/hooks/use-artifact-extraction";
import type { ActiveExtractionInfo } from "~/server/services";
import { ExtractionProgressBar } from "./extraction-progress-bar";

const SHELF_MAX_VISIBLE = 4;

/**
 * App-wide floating tracker for in-flight graph extractions, modeled
 * on dapp pending-tx indicators: a pinned bottom-right stack of
 * cards, each showing one artifact's progress bar + chunks-done /
 * total + a Pause button. Cards drop off the moment a run reaches
 * a terminal state (succeeded / failed / canceled) — terminal info
 * lives on the per-artifact panel.
 *
 * Mounted once in `__root.tsx` so it persists across route changes.
 * Polling cadence is owned by `useActiveExtractions`: fast while
 * there's at least one run, slow while idle, so an empty shelf
 * doesn't burn RPCs.
 */
export function ExtractionToastShelf() {
  const query = useActiveExtractions();
  const active = query.data ?? [];
  if (active.length === 0) return null;

  const visible = active.slice(0, SHELF_MAX_VISIBLE);
  const overflow = active.length - visible.length;

  return (
    <section
      className="fixed bottom-4 right-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 pointer-events-none"
      aria-label="Active graph extractions"
    >
      {visible.map((run) => (
        <div
          key={`${run.workspaceId}:${run.artifactId}`}
          className="pointer-events-auto"
        >
          <ExtractionToastCard run={run} />
        </div>
      ))}
      {overflow > 0 && (
        <div className="pointer-events-auto rounded-md border border-border/60 bg-background/80 backdrop-blur-md px-3 py-1.5 text-xs text-muted-foreground text-center shadow-sm">
          + {overflow} more extracting…
        </div>
      )}
    </section>
  );
}

type ExtractionToastCardProps = {
  run: ActiveExtractionInfo;
};

function ExtractionToastCard({ run }: ExtractionToastCardProps) {
  const cancelMutation = useCancelExtraction(run.workspaceId, run.artifactId);
  const label = run.title
    ? `Extracting "${truncate(run.title, 60)}"`
    : "Extracting graph…";

  return (
    <div className="rounded-lg border border-border/60 bg-background/95 backdrop-blur-md shadow-sm p-2 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <Link
          to="/w/$workspaceId/artifacts/$artifactId"
          params={{ workspaceId: run.workspaceId, artifactId: run.artifactId }}
          search={{ q: "", page: 1, limit: 25 }}
          className="text-xs font-medium hover:underline truncate flex-1 min-w-0"
          title={run.title ?? "Open artifact"}
        >
          {run.title ?? "Open artifact"}
        </Link>
        <div className="flex items-center gap-1 shrink-0">
          <Button
            size="icon"
            variant="ghost"
            className="size-6"
            disabled={run.canceling || cancelMutation.isPending}
            onClick={() => cancelMutation.mutate()}
            aria-label={run.canceling ? "Pausing" : "Pause extraction"}
            title={run.canceling ? "Pausing…" : "Pause extraction"}
          >
            {run.canceling ? (
              <PausingDot />
            ) : (
              <Pause className="size-3.5" aria-hidden />
            )}
          </Button>
        </div>
      </div>
      <ExtractionProgressBar
        startedAtMs={run.startedAtMs}
        chunksTotal={run.progress.chunksTotal}
        chunksExtracted={run.progress.chunksExtracted}
        chunksFailed={run.progress.chunksExtractionFailed}
        canceling={run.canceling}
        title={label}
        density="compact"
      />
    </div>
  );
}

function PausingDot() {
  return (
    <span className="relative flex size-2">
      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-75" />
      <span className="relative inline-flex size-2 rounded-full bg-amber-500" />
    </span>
  );
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
