import { match } from "@onrails/pattern";
import type { IngestionWarning } from "@renkonos/core";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DocumentIcon,
  GraphIcon,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, Clock, HardDrive, Sparkles } from "lucide-react";
import { formatBytes } from "~/lib/format-bytes";
import { formatDuration } from "~/lib/format-duration";
import { formatStorageImpactLabel } from "~/lib/ingestion-timing";
import { useAppState } from "~/providers/app-state";
import type { IngestWebResult } from "~/server/services";

type SuccessCardProps = {
  result: Extract<IngestWebResult, { ok: true }>;
  onReset: () => void;
};

export const SuccessCard = ({ result, onReset }: SuccessCardProps) => {
  const { workspaceId } = useAppState();
  const storageLabel = formatStorageImpactLabel(result.storageBytes);
  const storageValue =
    result.storageBytes > 0 ? formatBytes(result.storageBytes) : null;
  return (
    <Card className="border-status-healthy/30 overflow-hidden py-0 gap-0">
      <CardHeader className="border-b border-border/50 bg-status-healthy/5 pt-6">
        <CardTitle className="flex items-center gap-2 text-lg">
          <CheckCircle2 className="size-4 text-status-healthy" aria-hidden />
          Ingested
        </CardTitle>
        <CardDescription className="font-mono text-[11px] uppercase tracking-widest flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="inline-flex items-center gap-2">
            <Clock className="size-3" aria-hidden />
            {formatDuration(result.durationMs)}
          </span>
          {storageLabel ? (
            <span className="inline-flex items-center gap-2">
              <HardDrive className="size-3" aria-hidden />
              {storageLabel}
            </span>
          ) : null}
          <span className="truncate">{result.url}</span>
        </CardDescription>
      </CardHeader>
      <CardContent className="p-6 space-y-4">
        {result.resumed && (
          <Alert
            className="border-primary/35 bg-primary/5"
            role="status"
            aria-live="polite"
          >
            <AlertTitle className="text-sm font-medium">
              Matched existing content
            </AlertTitle>
            <AlertDescription className="text-sm">
              This page was already ingested for this workspace. Embeddings and
              graph steps were skipped where results already exist.
            </AlertDescription>
          </Alert>
        )}

        {result.warnings.length > 0 && (
          <section
            aria-label="Ingestion warnings"
            aria-live="polite"
            className="space-y-2"
          >
            {result.warnings.map((w) => (
              <Alert
                key={warningStableKey(w)}
                className="border-status-active/40 bg-status-active/5"
              >
                <AlertTitle className="text-sm font-medium text-foreground">
                  {formatWarningTitle(w)}
                </AlertTitle>
                <AlertDescription className="text-sm text-muted-foreground">
                  {formatWarningBody(w)}
                </AlertDescription>
              </Alert>
            ))}
          </section>
        )}

        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-mono uppercase text-muted-foreground tracking-wider mb-1">
              Title
            </div>
            <div className="text-sm font-medium">{result.title}</div>
          </div>
          <Badge
            variant={result.extractedGraph ? "default" : "outline"}
            className="font-mono text-[11px] uppercase tracking-widest shrink-0"
          >
            <GraphIcon className="size-3 mr-1" aria-hidden />
            Graph: {result.extractedGraph ? "ON" : "OFF"}
          </Badge>
        </div>

        {result.extractedGraph ? (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <Stat label="Chunks" value={result.stats.chunkCount} />
            <Stat label="Embeddings" value={result.stats.embeddingCount} />
            <Stat label="Entities" value={result.stats.entityCount} />
            <Stat label="Relations" value={result.stats.relationCount} />
            {storageValue ? (
              <Stat label="Storage" value={storageValue} />
            ) : null}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <Stat label="Chunks" value={result.stats.chunkCount} />
              <Stat label="Embeddings" value={result.stats.embeddingCount} />
              {storageValue ? (
                <Stat label="Storage" value={storageValue} />
              ) : null}
            </div>
            <div className="rounded-md border border-status-active/30 bg-status-active/5 p-3 text-[11px] text-muted-foreground">
              <strong className="font-mono uppercase">
                Graph extraction was off
              </strong>{" "}
              — no entities or relations were extracted from this artifact.
              Toggle <em>Extract Graph</em> on the form before submitting to
              populate the knowledge graph.
            </div>
          </>
        )}

        <div className="flex flex-wrap gap-2 pt-2">
          <Link
            to="/w/$workspaceId/artifacts/$artifactId"
            params={{ workspaceId, artifactId: result.artifactId }}
            search={{ q: "", page: 1, limit: 25 }}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-xs hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <DocumentIcon className="size-3.5" />
            View artifact
          </Link>
          <Button size="sm" variant="outline" onClick={onReset}>
            <Sparkles className="mr-2 size-3.5" />
            Ingest another
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

function warningStableKey(w: IngestionWarning): string {
  return (
    match(w)
      .with(
        { code: "embedding_partial" },
        (x) =>
          `embedding_partial-${x.failedChunks}-${x.totalChunks}-${x.message}`,
      )
      .with(
        { code: "extraction_failed" },
        (x) => `extraction_failed-${x.message}`,
      )
      .with({ code: "aborted" }, (x) => `aborted-${x.message}`)
      // Future-proof + runtime safety if API sends an unrecognized code.
      .otherwise((x) => `warning-unknown-${JSON.stringify(x)}`)
  );
}

function formatWarningTitle(w: IngestionWarning): string {
  return match(w)
    .with({ code: "embedding_partial" }, () => "Partial embeddings")
    .with({ code: "extraction_failed" }, () => "Graph extraction issue")
    .with({ code: "aborted" }, () => "Stopped early")
    .otherwise(() => "Warning");
}

function formatWarningBody(w: IngestionWarning): string {
  return match(w)
    .with(
      { code: "embedding_partial" },
      (x) =>
        `${x.failedChunks} of ${x.totalChunks} chunks failed to embed. ${x.message}`,
    )
    .with({ code: "extraction_failed" }, (x) => x.message)
    .with({ code: "aborted" }, (x) => x.message)
    .otherwise(() => "");
}

type SuccessStatProps = {
  label: string;
  value: number | string;
};

function Stat({ label, value }: SuccessStatProps) {
  return (
    <div className="rounded-md border border-border/50 bg-muted/20 p-3">
      <div className="text-[10px] font-mono uppercase text-muted-foreground tracking-wider">
        {label}
      </div>
      <div className="font-display text-2xl font-semibold">{value}</div>
    </div>
  );
}
