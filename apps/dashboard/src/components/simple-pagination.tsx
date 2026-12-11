import {
  cn,
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@renkonos/ui";
export type SimplePaginationProps = {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
};

/** Prev / “Page X of Y” / Next — thin app wrapper over shadcn Pagination. */
export const SimplePagination = ({
  currentPage,
  totalPages,
  onPageChange,
}: SimplePaginationProps) => {
  const atStart = currentPage <= 1;
  const atEnd = currentPage >= totalPages;

  return (
    <Pagination className="mx-0 w-auto justify-end">
      <PaginationContent>
        <PaginationItem>
          <PaginationPrevious
            href="#"
            aria-disabled={atStart}
            tabIndex={atStart ? -1 : undefined}
            className={cn(atStart && "pointer-events-none opacity-50")}
            onClick={(event) => {
              event.preventDefault();
              if (!atStart) onPageChange(currentPage - 1);
            }}
          />
        </PaginationItem>
        <PaginationItem>
          <span
            className="px-2 text-xs text-muted-foreground tabular-nums"
            aria-live="polite"
          >
            Page {currentPage} of {totalPages}
          </span>
        </PaginationItem>
        <PaginationItem>
          <PaginationNext
            href="#"
            aria-disabled={atEnd}
            tabIndex={atEnd ? -1 : undefined}
            className={cn(atEnd && "pointer-events-none opacity-50")}
            onClick={(event) => {
              event.preventDefault();
              if (!atEnd) onPageChange(currentPage + 1);
            }}
          />
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  );
};
