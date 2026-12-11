import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renkonos/ui";
import { SearchField } from "~/components/search-field";
import { formatPageRange } from "~/lib/format-page-range";

type EntitiesToolbarProps = {
  query: string;
  onQueryChange: (value: string) => void;
  typeFilter: string;
  entityTypes: string[];
  onTypeFilterChange: (value: string) => void;
  isPending: boolean;
  rangeStart: number;
  rangeEnd: number;
  total: number;
};

export const EntitiesToolbar = ({
  query,
  onQueryChange,
  typeFilter,
  entityTypes,
  onTypeFilterChange,
  isPending,
  rangeStart,
  rangeEnd,
  total,
}: EntitiesToolbarProps) => (
  <div className="flex flex-wrap items-center gap-3">
    <SearchField
      id="search-entities"
      name="entity-search"
      containerClassName="min-w-56 flex-1 border-border/50 bg-background/50"
      aria-label="Search entities by name or alias"
      placeholder="Search by name or alias…"
      value={query}
      onValueChange={onQueryChange}
      pending={isPending}
      clearable
    />

    <Select
      value={typeFilter}
      onValueChange={(value) => onTypeFilterChange(value ?? "all")}
    >
      <SelectTrigger
        aria-label="Filter by entity type"
        className="w-44 border-border/50 bg-background/50"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All types</SelectItem>
        {entityTypes.map((t) => (
          <SelectItem key={t} value={t}>
            {t}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>

    {/* Announced on filter changes — the table otherwise updates silently. */}
    <p
      className="ml-auto text-sm text-muted-foreground tabular-nums"
      role="status"
      aria-live="polite"
    >
      {formatPageRange({
        start: rangeStart,
        end: rangeEnd,
        total,
        singular: "entity",
        plural: "entities",
        emptyLabel: "No entities",
      })}
    </p>
  </div>
);
