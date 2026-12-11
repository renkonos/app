/** Shape of entity detail from getEntity (used for sheet content typing). */
export type EntityDetailShape = {
  id: string;
  name: string;
  type: string;
  aliases?: string[] | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  metadata?: Record<string, unknown> | null;
  relations?: Array<{
    id: string;
    type: string;
    fromId: string;
    toId: string;
    targetName: string;
    direction: string;
  }>;
};

/** Rows per page. Not a URL param — there is no UI to vary it. */
export const PAGE_SIZE = 15;

export type EntitiesSearch = {
  q?: string;
  /** Absent = all types; the `"all"` sentinel never reaches the URL. */
  type?: string;
  page?: number;
  /** When set, the entities page opens the detail sheet for this id on mount. */
  entity?: string;
};

export type EntitiesSearchParams = EntitiesSearch;

export type EntitiesUpdateSearchFn = (
  fn: (prev: EntitiesSearchParams) => EntitiesSearchParams,
) => void;

const optionalString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

/**
 * Absent or invalid values parse to `undefined` rather than materialized
 * defaults, so the optional types stay honest and `updateSearch` spreads
 * don't serialize noise like `?q=&type=all`.
 *
 * `page` is clamped to a positive integer. An unclamped `Number()` let
 * `?page=abc` through as NaN, which reached the repository as
 * `offset: NaN`.
 */
export const parseEntitiesSearchParams = (
  s: Record<string, unknown>,
): EntitiesSearchParams => {
  // `Number("")` is 0, so an empty `?page=` has to be rejected before the
  // numeric check or it materializes as page 1 in the URL.
  const rawPage =
    typeof s?.page === "number" || optionalString(s?.page) !== undefined
      ? Number(s.page)
      : Number.NaN;
  const type = optionalString(s?.type);
  return {
    q: optionalString(s?.q),
    type: type === "all" ? undefined : type,
    page: Number.isFinite(rawPage)
      ? Math.max(1, Math.trunc(rawPage))
      : undefined,
    entity: optionalString(s?.entity),
  };
};

export type EntitiesLoaderDeps = {
  q: string | undefined;
  type: string | undefined;
  page: number;
};

export const loaderDepsFromSearch = (
  search: EntitiesSearchParams,
): EntitiesLoaderDeps => ({
  q: search.q,
  type: search.type,
  page: search.page ?? 1,
});
