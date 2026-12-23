import {
  Badge,
  cn,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@renkonos/ui";
import { PaginatedPanel } from "~/components/paginated-panel";
import { useViewer } from "~/hooks/use-viewer";
import { absoluteLong, relativeShort } from "~/lib/dates";
import { EntitiesTableEmpty } from "./entities-table-empty";

export type EntityRow = {
  id: string;
  name: string;
  type: string;
  createdAt?: string;
};

type EntitiesTablePanelProps = {
  entities: EntityRow[];
  currentPage: number;
  totalPages: number;
  isFiltered: boolean;
  onEntityClick: (id: string) => void;
  onPageChange: (page: number) => void;
  onClearFilters: () => void;
};

type CreatedAgoProps = { createdAt: string };

const CreatedAgo = ({ createdAt }: CreatedAgoProps) => {
  const viewer = useViewer();
  return (
    <span title={absoluteLong(createdAt, viewer)} suppressHydrationWarning>
      {relativeShort(createdAt, viewer)}
    </span>
  );
};

const HEAD_CLASS = "text-xs font-medium text-muted-foreground";

export const EntitiesTablePanel = ({
  entities,
  currentPage,
  totalPages,
  isFiltered,
  onEntityClick,
  onPageChange,
  onClearFilters,
}: EntitiesTablePanelProps) => (
  <PaginatedPanel
    isEmpty={entities.length === 0}
    empty={
      <EntitiesTableEmpty
        isFiltered={isFiltered}
        onClearFilters={onClearFilters}
      />
    }
    pagination={{
      currentPage,
      totalPages,
      onPageChange,
      show: totalPages > 1,
    }}
  >
    <div className="flex-1 overflow-auto">
      <Table>
        <TableHeader className="sticky top-0 z-10 bg-card">
          <TableRow className="border-b border-border/60 hover:bg-transparent">
            <TableHead className={HEAD_CLASS}>Name</TableHead>
            <TableHead className={HEAD_CLASS}>Type</TableHead>
            <TableHead className={cn(HEAD_CLASS, "text-right")}>
              Added
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entities.map((e) => (
            // Row click for pointers, the name button for keyboard and
            // AT — one action, one tab stop per row.
            <TableRow
              key={e.id}
              onClick={() => onEntityClick(e.id)}
              className="cursor-pointer border-b border-border/60 transition-colors last:border-0 hover:bg-secondary/60"
            >
              <TableCell className="max-w-[420px]">
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onEntityClick(e.id);
                  }}
                  className="block w-full truncate rounded-sm text-left font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  {e.name}
                </button>
              </TableCell>
              <TableCell>
                <Badge
                  variant="secondary"
                  className="max-w-[180px] truncate font-normal"
                >
                  {e.type}
                </Badge>
              </TableCell>
              <TableCell className="text-right text-xs text-muted-foreground">
                {e.createdAt ? <CreatedAgo createdAt={e.createdAt} /> : "—"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  </PaginatedPanel>
);
