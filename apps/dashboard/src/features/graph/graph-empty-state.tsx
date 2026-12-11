import { Empty } from "@renkonos/ui";
import { GraphEmptyContent } from "~/components/graph-empty-content";

export const GraphEmptyState = () => (
  <Empty className="h-full justify-center border-none">
    <GraphEmptyContent />
  </Empty>
);
