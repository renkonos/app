import {
  Badge,
  Button,
  cn,
  DocumentIcon,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  IdChip,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { Clock, HardDrive, Plus } from "lucide-react";
import { PaginatedPanel } from "~/components/paginated-panel";
import { useViewer } from "~/hooks/use-viewer";
import { displayArtifactTypeFor } from "~/lib/code-language";
import { formatBytes } from "~/lib/format-bytes";
import { formatPageRange, pageRange } from "~/lib/format-page-range";
import { useAppState } from "~/providers/app-state";
import type { ArtifactListItem } from "~/server/services/artifacts";
import { ArtifactsPanelHeader } from "./artifacts-panel-header";

export type ArtifactsRegistryProps = {
  list: ArtifactListItem[];
  total: number;
  query: string;
  onQueryChange: (value: string) => void;
  currentPage: number;
  pageSize: number;
  onPageChange: (page: number) => void;
};

type ArtifactRegistryRowProps = {
  artifact: ArtifactListItem;
};

const ArtifactRegistryRow = ({ artifact }: ArtifactRegistryRowProps) => {
  const { workspaceId } = useAppState();
  const viewer = useViewer();
  return (
    <Link
      from="/w/$workspaceId/artifacts"
      to="/w/$workspaceId/artifacts/$artifactId"
      params={{ workspaceId, artifactId: artifact.id }}
      search={(prev) => prev}
      className={cn(
        "group flex items-center justify-between px-6 py-4 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        "hover:bg-muted/30",
      )}
    >
      <div className="flex min-w-0 items-center gap-4">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/5 transition-colors group-hover:bg-primary/10">
          <DocumentIcon
            className="size-5 text-primary/60 transition-colors group-hover:text-primary"
            aria-hidden
          />
        </div>
        <div className="min-w-0">
          <p
            className={cn(
              "text-sm font-semibold transition-colors group-hover:text-primary",
              artifact.title.includes("/") ? "truncate-start" : "truncate",
            )}
            title={artifact.title}
          >
            {artifact.title}
          </p>
          <div className="mt-1 flex items-center gap-2">
            <Badge
              variant="outline"
              className="h-5 rounded-sm border-border/50 px-1.5 font-mono text-[11px] uppercase tracking-widest"
            >
              {displayArtifactTypeFor({
                type: artifact.type,
                title: artifact.title,
              })}
            </Badge>
            {artifact.createdAt && (
              <time
                className="flex items-center gap-1 font-mono text-[11px] text-muted-foreground"
                dateTime={artifact.createdAt}
                suppressHydrationWarning
              >
                <Clock className="size-3" aria-hidden />
                {new Intl.DateTimeFormat(viewer.locale, {
                  dateStyle: "medium",
                  timeZone: viewer.timeZone,
                }).format(new Date(artifact.createdAt))}
              </time>
            )}
            {artifact.storageBytes > 0 ? (
              <span className="flex items-center gap-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                <HardDrive className="size-3" aria-hidden />
                {formatBytes(artifact.storageBytes)}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <div className="ml-4 flex shrink-0 items-center gap-4">
        <IdChip>{artifact.id.slice(0, 8)}</IdChip>
        <div className="flex size-8 items-center justify-center rounded-md border border-border/60 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
          <span className="text-xs">→</span>
        </div>
      </div>
    </Link>
  );
};

export function ArtifactsRegistry({
  list,
  total,
  query,
  onQueryChange,
  currentPage,
  pageSize,
  onPageChange,
}: ArtifactsRegistryProps) {
  const { workspaceId } = useAppState();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const { start, end } = pageRange(total, currentPage, pageSize, list.length);
  const summary = formatPageRange({
    start,
    end,
    total,
    singular: "artifact",
    plural: "artifacts",
    emptyLabel: "No artifacts found",
  });

  return (
    <PaginatedPanel
      header={
        <ArtifactsPanelHeader
          title="Object Registry"
          summary={summary}
          query={query}
          onQueryChange={onQueryChange}
          searchPlaceholder="Filter by title or content…"
          searchId="artifact-search"
        />
      }
      isEmpty={list.length === 0}
      empty={
        <Empty className="border-none py-20">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <DocumentIcon aria-hidden />
            </EmptyMedia>
            <EmptyTitle>No sources yet</EmptyTitle>
            <EmptyDescription>
              Ingest web pages, repository code, or connect MCP tools to build
              your knowledge base.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              size="sm"
              nativeButton={false}
              className="gap-2"
              render={
                <Link to="/w/$workspaceId/ingestion" params={{ workspaceId }}>
                  <Plus className="size-4" aria-hidden />
                  Add source
                </Link>
              }
            />
          </EmptyContent>
        </Empty>
      }
      pagination={{
        currentPage,
        totalPages,
        onPageChange,
        show: list.length > 0,
      }}
      footerClassName="border-border/50 bg-muted/5"
    >
      <div className="divide-y divide-border/50">
        {list.map((artifact) => (
          <ArtifactRegistryRow key={artifact.id} artifact={artifact} />
        ))}
      </div>
    </PaginatedPanel>
  );
}
