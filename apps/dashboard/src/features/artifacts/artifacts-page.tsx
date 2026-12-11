import {
  buttonVariants,
  SegmentedControl,
  type SegmentedControlOption,
} from "@renkonos/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { List, ListTree, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { PageHeader } from "~/layout/page-header";
import type { ArtifactTreeItem, RepoGroup } from "~/server/services";
import type { ArtifactListItem } from "~/server/services/artifacts";
import { ArtifactRepoFacet } from "./artifact-repo-facet";
import { ArtifactTree } from "./artifact-tree";
import { ArtifactsRegistry } from "./artifacts-registry";

type ArtifactsView = "list" | "tree";

type ArtifactsSearch = {
  q: string;
  repo: string;
  view: ArtifactsView;
  page: number;
  limit: number;
};

type ArtifactsListData = {
  items: ArtifactListItem[];
  total: number;
};

type ArtifactsPageProps = {
  workspaceId: string;
  list: ArtifactsListData;
  repos: RepoGroup[];
  tree: ArtifactTreeItem[];
  search: ArtifactsSearch;
};

const ARTIFACTS_VIEW_OPTIONS: readonly SegmentedControlOption<ArtifactsView>[] =
  [
    { value: "list", label: "List", icon: List },
    { value: "tree", label: "Tree", icon: ListTree },
  ];

export function ArtifactsPage({
  workspaceId,
  list,
  repos,
  tree,
  search,
}: ArtifactsPageProps) {
  const navigate = useNavigate({ from: "/w/$workspaceId/artifacts/" });
  const [query, setQuery] = useState(search.q);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (query !== search.q) {
        navigate({
          search: (prev) => ({ ...prev, q: query, page: 1 }),
        });
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query, search.q, navigate]);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Sources"
        description="Everything indexed in this workspace — browse, search, and open detail views."
      >
        <Link
          to="/w/$workspaceId/ingestion"
          params={{ workspaceId }}
          className={buttonVariants()}
        >
          <Plus className="mr-2 size-4" />
          Add source
        </Link>
      </PageHeader>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <ArtifactRepoFacet
          workspaceId={workspaceId}
          repos={repos}
          activeRepo={search.repo}
          onSelect={(repo) =>
            navigate({ search: (prev) => ({ ...prev, repo, page: 1 }) })
          }
        />
        <SegmentedControl
          label="Artifacts view"
          value={search.view}
          options={ARTIFACTS_VIEW_OPTIONS}
          onChange={(view) =>
            navigate({ search: (prev) => ({ ...prev, view }) })
          }
          showLabels
          className="ml-auto"
        />
      </div>
      {search.view === "tree" ? (
        <ArtifactTree items={tree} query={query} onQueryChange={setQuery} />
      ) : (
        <ArtifactsRegistry
          list={list.items}
          total={list.total}
          query={query}
          onQueryChange={setQuery}
          currentPage={search.page}
          pageSize={search.limit}
          onPageChange={(page) =>
            navigate({ search: (prev) => ({ ...prev, page }) })
          }
        />
      )}
    </div>
  );
}
