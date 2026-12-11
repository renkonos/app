import { CardHeader, CardTitle, MetaLabel } from "@renkonos/ui";
import { Database } from "lucide-react";
import type { ReactNode } from "react";
import { SearchField } from "~/components/search-field";

type ArtifactsPanelHeaderProps = {
  /** Panel title — "Object Registry" (list) or "Object Tree" (tree). */
  title: string;
  /** One-line count/summary under the title. */
  summary: ReactNode;
  query: string;
  onQueryChange: (value: string) => void;
  /** View-specific copy: list searches titles, tree searches paths. */
  searchPlaceholder: string;
  searchId: string;
};

/**
 * Shared header for the artifacts list and tree cards so both views read
 * the same: title + count on the left, an inline search on the right.
 */
export const ArtifactsPanelHeader = ({
  title,
  summary,
  query,
  onQueryChange,
  searchPlaceholder,
  searchId,
}: ArtifactsPanelHeaderProps) => (
  <CardHeader className="flex flex-col gap-3 border-b border-border/50 bg-muted/10 pt-6 sm:flex-row sm:items-center sm:justify-between">
    <div className="space-y-1">
      <CardTitle className="flex items-center gap-2 text-lg">
        <Database className="size-4 text-primary" aria-hidden />
        {title}
      </CardTitle>
      <MetaLabel as="p">{summary}</MetaLabel>
    </div>
    <SearchField
      id={searchId}
      name={searchId}
      containerClassName="w-full sm:max-w-xs bg-background"
      aria-label={searchPlaceholder}
      placeholder={searchPlaceholder}
      value={query}
      onValueChange={onQueryChange}
    />
  </CardHeader>
);
