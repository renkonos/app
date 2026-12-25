import { match } from "@onrails/pattern";
import { Badge, Button, cn, GraphIcon } from "@renkonos/ui";
import { CheckCircle2, Pause, Play, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { formatDuration, formatRate } from "~/lib/format-duration";
import type { ArtifactGraphPanelMode } from "./artifact-graph-panel-mode";

type ArtifactGraphStatProps = {
  label: string;
  value: number | string;
};

type ArtifactGraphSuccessRowProps = {
  chunksExtracted: number;
  chunksSkipped: number;
  durationMs: number;
};

type ArtifactGraphCanceledRowProps = {
  chunksExtracted: number;
  chunksTotal: number;
};

/** Action rows stack (full-width buttons) in narrow containers such as the
 * inspector side panel, and sit inline once the card has room. */
const actionRowClass =
  "flex flex-col items-stretch gap-2 pt-2 @sm/graph:flex-row @sm/graph:items-center @sm/graph:justify-between @sm/graph:gap-3";

type ArtifactGraphActionRowProps = {
  mode: ArtifactGraphPanelMode;
  onExtract: () => void;
  onForce: () => void;
  onCancel: () => void;
};

export const ArtifactGraphStat = ({ label, value }: ArtifactGraphStatProps) => (
  <div className="min-w-0 rounded-md border border-border/50 bg-muted/20 p-3">
    <div
      className="truncate text-[10px] font-mono uppercase text-muted-foreground tracking-wider"
      title={label}
    >
      {label}
    </div>
    <div className="truncate whitespace-nowrap font-display text-xl font-semibold tabular-nums @md/graph:text-2xl">
      {value}
    </div>
  </div>
);

export function ArtifactGraphSuccessRow({
  chunksExtracted,
  chunksSkipped,
  durationMs,
}: ArtifactGraphSuccessRowProps) {
  const avgPerChunk = formatRate(durationMs, chunksExtracted, "chunk");
  const summary = [
    `${chunksExtracted} extracted`,
    `${chunksSkipped} skipped`,
    formatDuration(durationMs),
    avgPerChunk ? `avg ${avgPerChunk}` : null,
  ].filter((s): s is string => s !== null);
  return (
    <div className="rounded-md border border-green-500/30 bg-green-500/5 p-3 text-sm flex items-start gap-3">
      <CheckCircle2 className="size-4 text-green-500 mt-0.5" aria-hidden />
      <div className="space-y-0.5">
        <div className="font-medium">Extraction complete</div>
        <div className="text-[11px] text-muted-foreground font-mono">
          {summary.join(" · ")}
        </div>
      </div>
    </div>
  );
}

export const ArtifactGraphCanceledRow = ({
  chunksExtracted,
  chunksTotal,
}: ArtifactGraphCanceledRowProps) => (
  <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-sm flex items-start gap-3">
    <Pause className="size-4 text-amber-500 mt-0.5" aria-hidden />
    <div className="space-y-0.5">
      <div className="font-medium">Extraction paused</div>
      <div className="text-[11px] text-muted-foreground font-mono">
        {chunksExtracted}/{chunksTotal} chunks done · click Resume to continue
        from here
      </div>
    </div>
  </div>
);

/** One action set per panel mode, matched exhaustively — no boolean
 * if-chain to fall through in the wrong order. */
export const ArtifactGraphActionRow = ({
  mode,
  onExtract,
  onForce,
  onCancel,
}: ArtifactGraphActionRowProps) =>
  match(mode)
    .returnType<ReactNode>()
    .with({ kind: "running" }, (m) => (
      <div className={cn(actionRowClass, "@sm/graph:justify-end")}>
        <Button
          size="sm"
          variant="outline"
          onClick={onCancel}
          disabled={m.canceling || m.cancelPending}
        >
          <Pause className="mr-2 size-3.5" />
          {m.canceling ? "Pausing…" : "Pause"}
        </Button>
      </div>
    ))
    .with({ kind: "paused" }, (m) => (
      <div className={actionRowClass}>
        <Badge
          variant="outline"
          className="self-start font-mono text-[11px] uppercase tracking-widest @sm/graph:self-auto"
        >
          Paused
        </Badge>
        <div className="flex items-center gap-2 *:flex-1 @sm/graph:*:flex-none">
          <Button size="sm" onClick={onExtract} disabled={m.starting}>
            <Play className="mr-2 size-3.5" />
            Resume
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={onForce}
            disabled={m.starting}
          >
            <RotateCcw className="mr-2 size-3.5" />
            Restart
          </Button>
        </div>
      </div>
    ))
    .with({ kind: "empty" }, (m) => (
      <div className={actionRowClass}>
        <p className="text-xs text-muted-foreground">
          No graph data extracted from this artifact yet.
        </p>
        <Button
          size="sm"
          onClick={onExtract}
          disabled={m.starting || m.progressLoading}
        >
          <GraphIcon className="mr-2 size-3.5" />
          Extract graph
        </Button>
      </div>
    ))
    .with({ kind: "extracted" }, (m) => (
      <div className={actionRowClass}>
        <Badge
          variant="outline"
          className="self-start font-mono text-[11px] uppercase tracking-widest @sm/graph:self-auto"
        >
          Graph extracted
        </Badge>
        <Button
          size="sm"
          variant="outline"
          onClick={onForce}
          disabled={m.starting}
        >
          <RotateCcw className="mr-2 size-3.5" />
          Re-extract (force)
        </Button>
      </div>
    ))
    .exhaustive();
