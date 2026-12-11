const DEFAULT_PAGE_LIMIT = 25;
const MAX_PAGE_LIMIT = 100;

export type PaginationOptions = {
  limit?: number;
  offset?: number;
};

export type PaginatedResult<T> = {
  items: T[];
  total: number;
  limit: number;
  offset: number;
};
type NormalizedPagination = {
  limit: number;
  offset: number;
};

export function normalizePagination(
  options: PaginationOptions = {},
): NormalizedPagination {
  const requestedLimit = options.limit ?? DEFAULT_PAGE_LIMIT;
  const requestedOffset = options.offset ?? 0;

  return {
    limit: Math.min(Math.max(requestedLimit, 1), MAX_PAGE_LIMIT),
    offset: Math.max(requestedOffset, 0),
  };
}

export const createPaginatedResult = <T>(
  items: T[],
  total: number,
  pagination: NormalizedPagination,
): PaginatedResult<T> => ({
  items,
  total,
  limit: pagination.limit,
  offset: pagination.offset,
});
