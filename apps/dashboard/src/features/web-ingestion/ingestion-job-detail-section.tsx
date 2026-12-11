import type { WorkerHeartbeatMetadata } from "@renkonos/core";
import type {
  ChunkTelemetryRow,
  PhaseDurationSummary,
} from "@renkonos/storage";
import { cn } from "@renkonos/ui";
import { AlertTriangle, ChevronRight, Cpu, XCircle } from "lucide-react";
import type {
  IngestionJobProgress,
  IngestionJobProgressWarning,
} from "~/server/services";

type IngestionJobDetailSectionProps = {
  progress: IngestionJobProgress;
  extractGraph: boolean;
};

/** Surface a chunk in "slowest" only past this — below it, timing is noise. */
const SLOW_CHUNK_MS = 5_000;

function formatMs(ms: number | null): string {
  if (ms == null || ms <= 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

const chunkMaxMs = (chunk: ChunkTelemetryRow): number =>
  Math.max(chunk.embeddingDurationMs ?? 0, chunk.extractionDurationMs ?? 0);

const PHASE_LABELS: Record<string, string> = {
  "embedding.chunk": "Embedding",
  "extraction.chunk": "Extraction",
  "fetch.document": "Fetch",
  "chunk.document": "Chunking",
};
const phaseLabel = (phase: string): string => PHASE_LABELS[phase] ?? phase;

/** Human titles for the machine warning codes from ingestion-observability. */
const WARNING_TITLES: Record<string, string> = {
  ollama_extraction_high_concurrency:
    "Extraction concurrency may stall progress",
  slow_extraction_phase: "Extraction ran slowly",
  slow_extraction_chunk: "A chunk was slow to extract",
  embedding_only_extraction_model: "Extraction model looks embedding-only",
  large_chunk_input: "Large chunk input",
  empty_model_output: "Model returned nothing",
  malformed_model_output: "Model output couldn't be parsed",
};
const warningTitle = (code: string): string => WARNING_TITLES[code] ?? "Notice";

type DiagHeadingProps = { children: React.ReactNode };
const DiagHeading = ({ children }: DiagHeadingProps) => (
  <h4 className="mb-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/70">
    {children}
  </h4>
);

type FailedChunksProps = { failed: ChunkTelemetryRow[] };
const FailedChunks = ({ failed }: FailedChunksProps) => (
  <div className="space-y-2.5 rounded-xl border border-destructive/30 bg-destructive/5 p-4">
    <h4 className="flex items-center gap-1.5 text-sm font-medium text-destructive">
      <XCircle className="size-4" aria-hidden />
      {failed.length} chunk{failed.length === 1 ? "" : "s"} couldn&apos;t be
      processed
    </h4>
    <ul className="space-y-2">
      {failed.map((chunk) => (
        <li
          key={chunk.chunkId}
          className="rounded-md border border-destructive/20 bg-background/50 p-2.5 text-xs"
        >
          <span className="font-mono font-medium">
            Chunk {chunk.chunkIndex + 1}
          </span>
          {chunk.embeddingError ? (
            <p className="mt-1 text-muted-foreground">
              <span className="text-destructive/90">Embedding:</span>{" "}
              {chunk.embeddingError}
            </p>
          ) : null}
          {chunk.extractionError ? (
            <p className="mt-1 text-muted-foreground">
              <span className="text-destructive/90">Extraction:</span>{" "}
              {chunk.extractionError}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
    <p className="text-xs text-muted-foreground">
      The rest of the document ingested normally.
    </p>
  </div>
);

type WorkerBlockProps = { heartbeat: WorkerHeartbeatMetadata | null };
function WorkerBlock({ heartbeat }: WorkerBlockProps) {
  if (!heartbeat?.currentPhase) return null;
  const chunkPos =
    heartbeat.currentChunkIndex != null && heartbeat.totalChunks != null
      ? `${heartbeat.currentPhase} · chunk ${heartbeat.currentChunkIndex + 1} of ${heartbeat.totalChunks}`
      : heartbeat.currentPhase;
  const model =
    heartbeat.provider && heartbeat.model
      ? `${heartbeat.provider} · ${heartbeat.model}`
      : (heartbeat.model ?? null);

  return (
    <div>
      <DiagHeading>Worker</DiagHeading>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-xs">
        <dt className="text-muted-foreground/70">Phase</dt>
        <dd className="text-foreground/90">{chunkPos}</dd>
        {model ? (
          <>
            <dt className="text-muted-foreground/70">Model</dt>
            <dd className="text-foreground/90">{model}</dd>
          </>
        ) : null}
      </dl>
    </div>
  );
}

type PhaseTimingProps = { rows: PhaseDurationSummary[] };
function PhaseTiming({ rows }: PhaseTimingProps) {
  if (rows.length === 0) return null;
  return (
    <div>
      <DiagHeading>Phase timing</DiagHeading>
      <table className="w-full border-collapse font-mono text-xs tabular-nums">
        <thead>
          <tr className="text-[10px] uppercase tracking-wide text-muted-foreground/70">
            <th className="pb-1.5 text-left font-medium">Phase</th>
            <th className="pb-1.5 text-right font-medium">Chunks</th>
            <th className="pb-1.5 text-right font-medium">Total</th>
            <th className="pb-1.5 text-right font-medium">Avg</th>
            <th className="pb-1.5 text-right font-medium">Max</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const avg = row.count > 0 ? row.totalDurationMs / row.count : 0;
            return (
              <tr key={row.phase} className="border-t border-border/30">
                <td className="py-1.5 text-foreground/90">
                  {phaseLabel(row.phase)}
                </td>
                <td className="py-1.5 text-right text-muted-foreground">
                  {row.count}
                  {row.failedCount > 0 ? (
                    <span className="text-destructive">
                      {" "}
                      · {row.failedCount} failed
                    </span>
                  ) : null}
                </td>
                <td className="py-1.5 text-right text-foreground/90">
                  {formatMs(row.totalDurationMs)}
                </td>
                <td className="py-1.5 text-right text-muted-foreground">
                  {formatMs(avg)}
                </td>
                <td className="py-1.5 text-right text-muted-foreground">
                  {formatMs(row.maxDurationMs)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type SlowestChunksProps = {
  slowest: ChunkTelemetryRow[];
  extractGraph: boolean;
};
const SlowestChunks = ({ slowest, extractGraph }: SlowestChunksProps) => (
  <div>
    <DiagHeading>
      Slowest chunks{" "}
      <span className="normal-case tracking-normal text-muted-foreground/60">
        (over {SLOW_CHUNK_MS / 1000}s)
      </span>
    </DiagHeading>
    <ul className="space-y-1 font-mono text-xs tabular-nums">
      {slowest.map((chunk) => (
        <li key={chunk.chunkId} className="flex justify-between gap-4">
          <span className="text-foreground/90">
            Chunk {chunk.chunkIndex + 1}
          </span>
          <span className="text-muted-foreground">
            embed {formatMs(chunk.embeddingDurationMs)}
            {extractGraph
              ? ` · extract ${formatMs(chunk.extractionDurationMs)}`
              : ""}
          </span>
        </li>
      ))}
    </ul>
  </div>
);

type NoticesProps = { warnings: IngestionJobProgressWarning[] };
function Notices({ warnings }: NoticesProps) {
  if (warnings.length === 0) return null;
  return (
    <div>
      <DiagHeading>Notices</DiagHeading>
      <div className="space-y-2">
        {warnings.map((warning) => {
          const tone =
            warning.severity === "error"
              ? {
                  box: "border-destructive/30 bg-destructive/5",
                  icon: "text-destructive",
                }
              : warning.severity === "warning"
                ? {
                    box: "border-status-active/30 bg-status-active/5",
                    icon: "text-status-active",
                  }
                : {
                    box: "border-border/50 bg-muted/20",
                    icon: "text-muted-foreground",
                  };
          return (
            <div
              key={`${warning.code}-${warning.chunkIndex ?? "job"}`}
              className={cn(
                "flex gap-2.5 rounded-md border p-2.5 text-xs",
                tone.box,
              )}
            >
              <AlertTriangle
                className={cn("mt-0.5 size-3.5 shrink-0", tone.icon)}
                aria-hidden
              />
              <div>
                <p className="font-medium text-foreground/90">
                  {warningTitle(warning.code)}
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {warning.message}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function IngestionJobDetailSection({
  progress,
  extractGraph,
}: IngestionJobDetailSectionProps) {
  const phaseSummary = progress.phaseSummary ?? [];
  const failed = progress.failedChunks ?? [];
  const warnings = progress.observabilityWarnings ?? [];
  const slowest = (progress.slowestChunks ?? []).filter(
    (chunk) => chunkMaxMs(chunk) >= SLOW_CHUNK_MS,
  );
  const hasHeartbeat = Boolean(progress.heartbeat?.currentPhase);
  const hasDiagnostics =
    phaseSummary.length > 0 ||
    slowest.length > 0 ||
    warnings.length > 0 ||
    hasHeartbeat;

  if (failed.length === 0 && !hasDiagnostics) return null;

  const summaryTag =
    warnings.length > 0
      ? `${warnings.length} notice${warnings.length === 1 ? "" : "s"}`
      : hasHeartbeat
        ? "live"
        : "timing";

  return (
    <section aria-label="Ingestion diagnostics" className="space-y-3">
      {failed.length > 0 ? <FailedChunks failed={failed} /> : null}

      {hasDiagnostics ? (
        <details className="group rounded-xl border border-border/50 bg-background/40">
          <summary className="flex cursor-pointer list-none items-center gap-2 p-4 text-xs font-medium uppercase tracking-wide text-muted-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRight
              className="size-3.5 text-muted-foreground/60 transition-transform group-open:rotate-90 motion-reduce:transition-none"
              aria-hidden
            />
            <Cpu className="size-3.5" aria-hidden />
            Diagnostics &amp; timing
            <span className="ml-auto font-mono normal-case tracking-normal text-muted-foreground/60">
              {summaryTag}
            </span>
          </summary>
          <div className="space-y-5 border-t border-border/40 p-4 pt-4">
            <WorkerBlock heartbeat={progress.heartbeat} />
            <PhaseTiming rows={phaseSummary} />
            {slowest.length > 0 ? (
              <SlowestChunks slowest={slowest} extractGraph={extractGraph} />
            ) : null}
            <Notices warnings={warnings} />
          </div>
        </details>
      ) : null}
    </section>
  );
}
