import { type SQL, sql } from "drizzle-orm";
import { artifacts } from "../schema";

/**
 * Artifact-level narrowing applied *inside* a retrieval branch's SQL rather
 * than after hydration. Both date bounds are inclusive, matching the
 * post-hydration filter in SearchService they replace.
 *
 * Filtering after hydration was a recall bug, not just wasted work: the
 * branches return their top-N by relevance, so a dated match outside that
 * window was never a candidate to filter in the first place.
 */
export type ArtifactScopeFilter = {
  type?: string;
  dateFrom?: Date;
  dateTo?: Date;
  /**
   * Which timestamp the bounds apply to (issue #250). `ingested` (default) is
   * `created_at`; `occurred` is event time, coalescing to `created_at` for
   * artifacts whose event date is unknown.
   */
  timeField?: "ingested" | "occurred";
};

/** See the identically-shaped expression in `repositories/artifact.ts`. */
const scopeTimeExpr = (scope: ArtifactScopeFilter): SQL =>
  scope.timeField === "occurred"
    ? sql`coalesce(${artifacts.occurredAt}, ${artifacts.createdAt})`
    : sql`${artifacts.createdAt}`;

/**
 * Whether the scope narrows anything — i.e. whether a branch that reaches
 * `artifacts` only for filtering needs to join it at all.
 */
export const hasArtifactScope = (
  scope: ArtifactScopeFilter | undefined,
): scope is ArtifactScopeFilter =>
  Boolean(scope?.type || scope?.dateFrom || scope?.dateTo);

/**
 * `AND`-prefixed predicates for a WHERE clause already scoped to a workspace,
 * for use in the raw-SQL branches. Empty when nothing is filtered, so the
 * unscoped common case emits exactly the SQL it always did.
 *
 * Timestamps are passed as ISO strings with an explicit cast rather than as
 * `Date` values: the comparison is against `timestamptz`, and the cast makes
 * the intended type independent of how the driver happens to encode a Date.
 */
export const artifactScopeSql = (
  scope: ArtifactScopeFilter | undefined,
): SQL => {
  const parts: SQL[] = [];
  if (scope?.type) parts.push(sql`AND ${artifacts.type} = ${scope.type}`);
  const at = scope ? scopeTimeExpr(scope) : sql`${artifacts.createdAt}`;
  if (scope?.dateFrom)
    parts.push(sql`AND ${at} >= ${scope.dateFrom.toISOString()}::timestamptz`);
  if (scope?.dateTo)
    parts.push(sql`AND ${at} <= ${scope.dateTo.toISOString()}::timestamptz`);
  return sql.join(parts, sql` `);
};
