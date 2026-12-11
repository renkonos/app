/** Format the “Showing X–Y of Z …” label used by paginated list UIs. */
export type FormatPageRangeInput = {
  start: number;
  end: number;
  total: number;
  singular: string;
  plural: string;
  emptyLabel?: string;
};

export const formatPageRange = ({
  start,
  end,
  total,
  singular,
  plural,
  emptyLabel,
}: FormatPageRangeInput): string => {
  if (total === 0) return emptyLabel ?? `No ${plural}`;
  const noun = total === 1 ? singular : plural;
  return `Showing ${start}–${end} of ${total} ${noun}`;
};

/** Inclusive 1-based range for the current page of a server-paginated list. */
export type PageRange = {
  start: number;
  end: number;
};

export const pageRange = (
  total: number,
  currentPage: number,
  pageSize: number,
  pageLength: number,
): PageRange => {
  if (total === 0) return { start: 0, end: 0 };
  const start = (currentPage - 1) * pageSize + 1;
  const end = Math.min((currentPage - 1) * pageSize + pageLength, total);
  return { start, end };
};
