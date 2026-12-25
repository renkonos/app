import { cn, DocumentIcon, IconAction, Input, SourcesIcon } from "@renkonos/ui";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { GitBranch, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useShellView } from "~/layout/shell/workbench-views";
import { fetchServerValue } from "~/server/response";
import {
  type ArtifactTreeItem,
  listArtifactTree,
  listRepoGroups,
  type RepoGroup,
} from "~/server/services";

type ReposListBodyProps = {
  readonly repos: readonly RepoGroup[];
  readonly activeRepo: string;
  readonly onSelect: (repo: string) => void;
};

const ReposListBody = ({ repos, activeRepo, onSelect }: ReposListBodyProps) => (
  <ul className="flex flex-col gap-0.5 p-2">
    <li>
      <button
        type="button"
        onClick={() => onSelect("")}
        className={cn(
          "flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-xs transition-colors",
          activeRepo === ""
            ? "bg-accent font-medium text-accent-foreground"
            : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
        )}
      >
        <span className="truncate">All sources</span>
      </button>
    </li>
    {repos.map((group) => {
      const active = activeRepo === group.repo;
      return (
        <li key={group.repo}>
          <button
            type="button"
            onClick={() => onSelect(group.repo)}
            className={cn(
              "flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left font-mono text-xs transition-colors",
              active
                ? "bg-accent font-medium text-accent-foreground"
                : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
            )}
          >
            <span className="truncate">{group.repo}</span>
            <span className="shrink-0 tabular-nums text-[11px] opacity-70">
              {group.count}
            </span>
          </button>
        </li>
      );
    })}
  </ul>
);

type SourcesExplorerBodyProps = {
  readonly workspaceId: string;
  readonly items: readonly ArtifactTreeItem[];
  readonly activeArtifactId?: string;
  readonly isPending: boolean;
};

function SourcesExplorerBody({
  workspaceId,
  items,
  activeArtifactId,
  isPending,
}: SourcesExplorerBodyProps) {
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const visible = useMemo(() => {
    const filtered = needle
      ? items.filter(
          (item) =>
            item.title.toLowerCase().includes(needle) ||
            (item.path?.toLowerCase().includes(needle) ?? false),
        )
      : items;
    return filtered.slice(0, 120);
  }, [items, needle]);

  return (
    <div className="flex flex-col gap-2 p-2">
      <Input
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filter sources…"
        aria-label="Filter sources"
        className="h-7 text-xs"
      />
      {isPending ? (
        <p className="px-2 py-2 text-xs text-muted-foreground">Loading…</p>
      ) : visible.length === 0 ? (
        <p className="px-2 py-2 text-xs text-muted-foreground">
          {items.length === 0 ? "No sources indexed yet." : "No matches."}
        </p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {visible.map((item) => {
            const active = item.id === activeArtifactId;
            return (
              <li key={item.id}>
                <Link
                  to="/w/$workspaceId/artifacts/$artifactId"
                  params={{ workspaceId, artifactId: item.id }}
                  search={(prev) => prev}
                  className={cn(
                    "flex items-center gap-2 rounded-sm px-2 py-1.5 text-xs transition-colors",
                    active
                      ? "bg-accent font-medium text-accent-foreground"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                  )}
                >
                  <DocumentIcon className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{item.path || item.title}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function useReposExplorerView(workspaceId: string, activeRepo: string) {
  const navigate = useNavigate();
  const reposQuery = useQuery({
    queryKey: ["sources-explorer", "repos", workspaceId],
    queryFn: () =>
      fetchServerValue(
        () => listRepoGroups({ data: { workspaceId } }),
        [] as RepoGroup[],
      ),
    staleTime: 30_000,
  });
  const repos = reposQuery.data ?? [];

  const view = useMemo(
    () =>
      repos.length === 0
        ? null
        : {
            title: "Repositories",
            icon: <GitBranch className="size-3.5 shrink-0" aria-hidden />,
            body: (
              <ReposListBody
                repos={repos}
                activeRepo={activeRepo}
                onSelect={(repo) =>
                  void navigate({
                    to: "/w/$workspaceId/artifacts",
                    params: { workspaceId },
                    search: (prev) => ({ ...prev, repo, page: 1 }),
                  })
                }
              />
            ),
          },
    [repos, activeRepo, navigate, workspaceId],
  );
  useShellView("repos", view);
}

function useSourcesListView(
  workspaceId: string,
  activeRepo: string,
  activeArtifactId?: string,
) {
  const navigate = useNavigate();
  const treeQuery = useQuery({
    queryKey: ["sources-explorer", "tree", workspaceId, activeRepo],
    queryFn: () =>
      fetchServerValue(
        () =>
          listArtifactTree({
            data: { workspaceId, repo: activeRepo || undefined },
          }),
        [] as ArtifactTreeItem[],
      ),
    staleTime: 30_000,
  });
  const items = treeQuery.data ?? [];

  const view = useMemo(
    () => ({
      title: "Sources",
      icon: <SourcesIcon className="size-3.5 shrink-0" aria-hidden />,
      actions: (
        <IconAction
          label="Add source"
          onClick={() =>
            void navigate({
              to: "/w/$workspaceId/ingestion",
              params: { workspaceId },
            })
          }
        >
          <Plus className="size-3.5" />
        </IconAction>
      ),
      body: (
        <SourcesExplorerBody
          workspaceId={workspaceId}
          items={items}
          activeArtifactId={activeArtifactId}
          isPending={treeQuery.isPending}
        />
      ),
    }),
    [workspaceId, items, activeArtifactId, treeQuery.isPending, navigate],
  );
  useShellView("sources", view);
}

/**
 * Registers the Sources Primary side-panel views (`Repos` + `Sources` explorer)
 * at the `/artifacts` layout route so they persist across index and `$artifactId`.
 */
export function useSourcesExplorerViews(
  workspaceId: string,
  activeRepo: string,
  activeArtifactId?: string,
) {
  useReposExplorerView(workspaceId, activeRepo);
  useSourcesListView(workspaceId, activeRepo, activeArtifactId);
}
