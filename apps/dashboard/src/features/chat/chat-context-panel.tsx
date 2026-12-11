import type { ArtifactReference } from "@renkonos/core";
import { MetaLabel } from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { FileText } from "lucide-react";
import { ContextUsageDetails, type UsageSummary } from "./context-usage-panel";

type ChatContextPanelProps = {
  readonly workspaceId: string;
  readonly summary: UsageSummary | null;
  readonly sources: readonly ArtifactReference[];
};

export const ChatContextPanel = ({
  workspaceId,
  summary,
  sources,
}: ChatContextPanelProps) => (
  <div className="flex flex-col divide-y divide-border/60">
    {summary ? (
      <ContextUsageDetails summary={summary} />
    ) : (
      <div className="px-3 py-3 text-xs text-muted-foreground">
        Send a message to inspect token usage.
      </div>
    )}

    <section className="flex flex-col gap-2 px-3 py-3">
      <div className="flex items-center justify-between gap-2">
        <MetaLabel as="h3">Referenced sources</MetaLabel>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {sources.length}
        </span>
      </div>

      {sources.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Sources cited or attached in this conversation appear here.
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {sources.map((ref) => (
            <li key={ref.artifactId}>
              <Link
                to="/w/$workspaceId/artifacts/$artifactId"
                params={{ workspaceId, artifactId: ref.artifactId }}
                className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-xs text-foreground/90 transition-colors hover:bg-muted/60"
              >
                <FileText
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <span className="truncate">{ref.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  </div>
);
