import { Card, cn } from "@renkonos/ui";
import type { ReactNode } from "react";
import {
  SimplePagination,
  type SimplePaginationProps,
} from "./simple-pagination";

export type PaginatedPanelProps = {
  /** Optional chrome above the scroll body (search header, etc.). */
  header?: ReactNode;
  /** Rendered when `isEmpty` is true. */
  empty?: ReactNode;
  isEmpty?: boolean;
  children: ReactNode;
  /** When set and `show` is true (default), renders the shared footer. */
  pagination?: SimplePaginationProps & {
    show?: boolean;
  };
  className?: string;
  contentClassName?: string;
  footerClassName?: string;
};

/**
 * Shared Card shell for paginated indexes: optional header, empty-or-body,
 * and a border-t footer wrapping {@link SimplePagination}.
 */
export const PaginatedPanel = ({
  header,
  empty,
  isEmpty = false,
  children,
  pagination,
  className,
  contentClassName,
  footerClassName,
}: PaginatedPanelProps) => {
  const showFooter =
    pagination != null && (pagination.show ?? pagination.totalPages > 1);

  return (
    <Card
      className={cn(
        "flex flex-col gap-0 overflow-hidden border-border/50 py-0",
        className,
      )}
    >
      {header}
      <div className={cn("min-h-0 flex-1", contentClassName)}>
        {isEmpty ? empty : children}
      </div>
      {showFooter && pagination ? (
        <div
          className={cn(
            "shrink-0 border-t border-border/60 p-3",
            footerClassName,
          )}
        >
          <SimplePagination
            currentPage={pagination.currentPage}
            totalPages={pagination.totalPages}
            onPageChange={pagination.onPageChange}
          />
        </div>
      ) : null}
    </Card>
  );
};
