import {
  asyncAfter,
  err,
  ok,
  type Result,
  type ResultAsync,
  trySync,
} from "@onrails/result";
import { type Db, getDb } from "./db-state";

export type { Db } from "./db-state";

/**
 * Handle passed to `db.transaction(async (tx) => ...)` callbacks. Derived
 * once here instead of each repo re-deriving it with nested Parameters<>.
 */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * A page of rows plus the unfiltered total for the same filter set —
 * the repo-side shape backing paginated list endpoints. Presentation
 * concerns (limit/offset echo, DTO mapping) stay with the caller.
 */
export type Paged<T> = {
  items: T[];
  total: number;
};

/**
 * Lifts a throwing per-row mapper (typically `Schema.parse`) over a row
 * array. Slots directly into `.andThen(...)` after a select.
 */
export const parseRows =
  <Row, T>(parse: (row: Row) => T) =>
  (rows: Row[]): Result<T[], Error> =>
    trySync(() => rows.map(parse));

/**
 * Same as `parseRows` for a single optional row: `findFirst` returns
 * `Row | undefined`; absence maps to Ok(null), presence is parsed.
 */
export const parseRowOrNull =
  <Row, T>(parse: (row: Row) => T) =>
  (row: Row | null | undefined): Result<T | null, Error> =>
    row == null ? ok(null) : trySync(() => parse(row));

/**
 * First row of an INSERT/UPDATE ... RETURNING result, or Err. Postgres
 * returns zero rows when the WHERE matched nothing — callers that treat
 * that as a failure funnel through here so the error style is uniform.
 */
export const firstRowOr =
  <Row>(message: string) =>
  ([row]: Row[]): Result<Row, Error> =>
    row ? ok(row) : err(new Error(message));

/**
 * `firstRowOr` + parse in one step: the dominant shape after
 * INSERT/UPDATE ... RETURNING, where the single returned row is mapped
 * into a domain object. Not for use inside `db.transaction` callbacks —
 * there, `throw` is what triggers the rollback.
 */
export const parseFirstRowOr =
  <Row, T>(parse: (row: Row) => T, message: string) =>
  ([row]: Row[]): Result<T, Error> =>
    row ? trySync(() => parse(row)) : err(new Error(message));

/**
 * Validates input via a throwing parser (typically `Schema.parse`) before
 * touching the database. Replaces the repeated
 * `asyncAfter(trySync(() => Schema.parse(x)), fn)` preamble.
 */
export const withValidated = <T, U>(
  parse: () => T,
  fn: (validated: T) => ResultAsync<U, Error>,
): ResultAsync<U, Error> => asyncAfter(trySync(parse), fn);

/**
 * `db` is a lazy getter, not a constructor default, so that module-level
 * `new SomeRepository()` singletons (common in integration test files)
 * don't force `getDb()` before `initializeStorage(settings)` has run in
 * `beforeAll` — construction now only needs to happen before first use.
 */
export abstract class Repository {
  protected get db(): Db {
    return getDb();
  }
}

/**
 * `hnsw.ef_search` for a top-k vector search: how many rows the index walk
 * keeps. Postgres applies every filter (workspace, model, artifact scope)
 * after the walk, so a low value misses neighbours and can return fewer rows
 * than the limit. 1000 is the maximum that pgvector accepts. On 20,000 bge-m3
 * chunks it raises recall@50 from 0.89 to above 0.99 and adds about 6 ms to an
 * unfiltered search. A filter that matches few rows near the query costs more:
 * about 80 ms in a table of 58,000 rows.
 *
 * Callers issue `SET LOCAL` in the same transaction as the query.
 */
export const HNSW_EF_SEARCH = 1000;
