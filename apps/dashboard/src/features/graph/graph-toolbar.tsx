import { SearchField } from "~/components/search-field";
import { PageHeader } from "~/layout/page-header";

type GraphToolbarProps = {
  nodeSearch: string;
  onNodeSearchChange: (value: string) => void;
};

export const GraphToolbar = ({
  nodeSearch,
  onNodeSearchChange,
}: GraphToolbarProps) => (
  <div className="flex shrink-0 items-center justify-between">
    <PageHeader
      title="Graph"
      description="Force-directed view of entities and relations in this workspace."
      className="mb-0 border-0 pb-0"
    />
    <SearchField
      name="graph-node-search"
      containerClassName="w-64 border-border/50 bg-background/50"
      placeholder="Filter by name…"
      aria-label="Filter graph nodes by name"
      value={nodeSearch}
      onValueChange={onNodeSearchChange}
    />
  </div>
);
