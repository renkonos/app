import { useSidebar } from "@renkonos/ui";
import { Boxes, GitMerge } from "lucide-react";
import { useCallback, useMemo } from "react";
import { PageHeader } from "~/layout/page-header";
import { useShellPanels, useShellView } from "~/layout/shell/workbench-views";
import { useAppState } from "~/providers/app-state";
import { EntitiesTablePanel } from "./entities-table-panel";
import { EntitiesToolbar } from "./entities-toolbar";
import { EntityDetailBody } from "./entity-detail-body";
import { EntityDetailFallback } from "./entity-detail-fallback";
import { EntityDetailSheet } from "./entity-detail-sheet";
import type { EntitiesLoaderData } from "./load-entities-data";
import { MergeSuggestionsPanel } from "./merge-suggestions-panel";
import type { EntitiesSearchParams, EntitiesUpdateSearchFn } from "./types";
import { useEntitiesPage } from "./use-entities-page";

export type { EntitiesUpdateSearchFn } from "./types";

type EntitiesPageProps = {
  loaderData: EntitiesLoaderData | undefined;
  search: EntitiesSearchParams;
  updateSearch: EntitiesUpdateSearchFn;
};

type EntitiesShellViewsArgs = {
  readonly workspaceId: string;
  readonly isDetailOpen: boolean;
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly entity: ReturnType<
    typeof useEntitiesPage
  >["entityDetailQuery"]["data"];
  readonly onEntityClick: (id: string) => void;
};

function useEntitiesShellViews({
  workspaceId,
  isDetailOpen,
  isPending,
  isError,
  entity,
  onEntityClick,
}: EntitiesShellViewsArgs) {
  const inspectorView = useMemo(
    () => ({
      title: "Inspector",
      icon: <Boxes className="size-3.5 shrink-0" aria-hidden />,
      body: !isDetailOpen ? (
        <p className="p-4 text-xs text-muted-foreground">
          Select an entity to inspect its aliases, relations, and metadata.
        </p>
      ) : isPending ? (
        <EntityDetailFallback state="loading" docked />
      ) : isError ? (
        <EntityDetailFallback state="error" docked />
      ) : !entity ? (
        <EntityDetailFallback state="missing" docked />
      ) : (
        <EntityDetailBody
          entity={entity}
          onEntityClick={onEntityClick}
          docked
        />
      ),
    }),
    [isDetailOpen, isPending, isError, entity, onEntityClick],
  );

  const mergesView = useMemo(
    () => ({
      title: "Merge suggestions",
      icon: <GitMerge className="size-3.5 shrink-0" aria-hidden />,
      body: (
        <div className="p-2">
          <MergeSuggestionsPanel workspaceId={workspaceId} />
        </div>
      ),
    }),
    [workspaceId],
  );

  useShellView("entityInspector", inspectorView);
  useShellView("entityMerges", mergesView);
}

type EntitiesMobileFallbackProps = {
  readonly workspaceId: string;
  readonly isMobile: boolean;
  readonly page: ReturnType<typeof useEntitiesPage>;
};

const EntitiesMobileFallback = ({
  workspaceId,
  isMobile,
  page,
}: EntitiesMobileFallbackProps) => (
  <>
    <div className="md:hidden">
      <MergeSuggestionsPanel workspaceId={workspaceId} />
    </div>
    {isMobile && (
      <EntityDetailSheet
        open={page.isDetailOpen}
        onOpenChange={(open) => {
          if (!open) page.closeEntity();
        }}
        isPending={page.entityDetailQuery.isPending}
        isError={page.entityDetailQuery.isError}
        entity={page.entityDetailQuery.data ?? undefined}
        onEntityClick={page.openEntity}
      />
    )}
  </>
);

export function EntitiesPage({
  loaderData,
  search,
  updateSearch,
}: EntitiesPageProps) {
  const { workspaceId } = useAppState();
  const { isMobile } = useSidebar();
  const { openSecondary } = useShellPanels();
  const page = useEntitiesPage({
    loaderData,
    search,
    updateSearch,
    workspaceId,
  });

  const { openEntity } = page;
  const handleEntityClick = useCallback(
    (id: string) => {
      openEntity(id);
      if (!isMobile) openSecondary();
    },
    [openEntity, isMobile, openSecondary],
  );

  useEntitiesShellViews({
    workspaceId,
    isDetailOpen: page.isDetailOpen,
    isPending: page.entityDetailQuery.isPending,
    isError: page.entityDetailQuery.isError,
    entity: page.entityDetailQuery.data ?? undefined,
    onEntityClick: handleEntityClick,
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Entities"
        description="Look up an entity to inspect its aliases, relations, and source metadata."
      />
      <div className="flex flex-col gap-3">
        <EntitiesToolbar
          query={page.query}
          onQueryChange={page.setQuery}
          typeFilter={page.typeFilter}
          entityTypes={page.entityTypes}
          onTypeFilterChange={page.setTypeFilter}
          isPending={page.isDebouncing}
          rangeStart={page.rangeStart}
          rangeEnd={page.rangeEnd}
          total={page.total}
        />
        <EntitiesTablePanel
          entities={page.entitiesList}
          currentPage={page.page}
          totalPages={page.totalPages}
          isFiltered={page.isFiltered}
          onEntityClick={handleEntityClick}
          onPageChange={page.setPage}
          onClearFilters={page.clearFilters}
        />
      </div>
      <EntitiesMobileFallback
        workspaceId={workspaceId}
        isMobile={isMobile}
        page={page}
      />
    </div>
  );
}
