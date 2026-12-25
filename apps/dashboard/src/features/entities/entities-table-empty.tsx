import {
  Button,
  buttonVariants,
  cn,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EntitiesIcon,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { Plus, SearchX } from "lucide-react";
import { useAppState } from "~/providers/app-state";

type EntitiesTableEmptyProps = {
  /** True when a query or type filter is active — a filtered miss, not an empty workspace. */
  isFiltered: boolean;
  onClearFilters: () => void;
};

/**
 * The two empty states are different problems with different exits: a
 * filtered miss needs the filters cleared, an empty workspace needs a
 * source ingested.
 */
export const EntitiesTableEmpty = ({
  isFiltered,
  onClearFilters,
}: EntitiesTableEmptyProps) => {
  const { workspaceId } = useAppState();

  return (
    <Empty className="py-16">
      {isFiltered ? (
        <>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchX aria-hidden />
            </EmptyMedia>
            <EmptyTitle>No entities match these filters</EmptyTitle>
            <EmptyDescription>
              Try a different name, or widen the type filter.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" size="sm" onClick={onClearFilters}>
              Clear filters
            </Button>
          </EmptyContent>
        </>
      ) : (
        <>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <EntitiesIcon aria-hidden />
            </EmptyMedia>
            <EmptyTitle>No entities yet</EmptyTitle>
            <EmptyDescription>
              Entities are extracted from ingested sources. Add a source to
              populate this workspace.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Link
              to="/w/$workspaceId/ingestion"
              params={{ workspaceId }}
              className={cn(buttonVariants({ variant: "default", size: "sm" }))}
            >
              <Plus className="size-3.5" aria-hidden />
              Add source
            </Link>
          </EmptyContent>
        </>
      )}
    </Empty>
  );
};
