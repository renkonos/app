import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  MetaLabel,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { ExternalLink, Newspaper } from "lucide-react";
import { InlineEmpty } from "~/components/inline-empty";
import { useViewer } from "~/hooks/use-viewer";
import { absoluteLong, relativeShort } from "~/lib/dates";
import { useAppState } from "~/providers/app-state";
import type { RecentWebArtifact } from "~/server/services";

type RecentWebArtifactsCardProps = {
  items: RecentWebArtifact[];
  loading: boolean;
};

type RecentArtifactRowProps = {
  artifact: RecentWebArtifact;
};

export const RecentWebArtifactsCard = ({
  items,
  loading,
}: RecentWebArtifactsCardProps) => {
  const { workspaceId } = useAppState();
  return (
    <Card className="border-border/50">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Newspaper className="size-3.5 text-primary" aria-hidden />
          Recent Web Ingests
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {loading ? (
          <p className="text-xs text-muted-foreground italic">Loading…</p>
        ) : items.length === 0 ? (
          <InlineEmpty
            icon={
              <Newspaper
                className="size-3.5 text-muted-foreground/70"
                aria-hidden
              />
            }
          >
            No web artifacts yet in this workspace.
          </InlineEmpty>
        ) : (
          <>
            {items.map((a) => (
              <RecentArtifactRow key={a.id} artifact={a} />
            ))}
            <Link
              to="/w/$workspaceId/artifacts"
              params={{ workspaceId }}
              search={{ q: "", page: 1, limit: 25 }}
              className="inline-block pt-1 text-xs text-primary hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              View all artifacts →
            </Link>
          </>
        )}
      </CardContent>
    </Card>
  );
};

function RecentArtifactRow({ artifact }: RecentArtifactRowProps) {
  const { workspaceId } = useAppState();
  const host = hostnameOf(artifact.url);
  const viewer = useViewer();
  const relative = relativeShort(artifact.createdAt, viewer);
  const absolute = absoluteLong(artifact.createdAt, viewer);

  return (
    <article className="group relative">
      <Link
        to="/w/$workspaceId/artifacts/$artifactId"
        params={{ workspaceId, artifactId: artifact.id }}
        search={{ q: "", page: 1, limit: 25 }}
        aria-label={`Open artifact: ${artifact.title}`}
        className="block rounded-md border border-border/60 bg-secondary/70 p-3 transition-colors hover:border-border/80 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <h3 className="text-sm font-medium line-clamp-2">{artifact.title}</h3>
        {artifact.excerpt && (
          <p className="mt-1.5 text-xs text-muted-foreground line-clamp-2">
            {artifact.excerpt}
          </p>
        )}
        <div className="mt-2 flex items-center justify-between gap-2">
          {host && (
            <span className="truncate font-mono text-xs text-muted-foreground">
              {host}
            </span>
          )}
          <MetaLabel
            className="shrink-0"
            title={absolute}
            suppressHydrationWarning
          >
            {relative}
          </MetaLabel>
        </div>
      </Link>
      {artifact.url && (
        <a
          href={artifact.url}
          target="_blank"
          rel="noreferrer noopener"
          aria-label={`Open source URL${host ? ` (${host})` : ""} in new tab`}
          className="absolute right-2 top-2 z-10 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100"
        >
          <ExternalLink className="size-3.5" aria-hidden />
        </a>
      )}
    </article>
  );
}

function hostnameOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}
