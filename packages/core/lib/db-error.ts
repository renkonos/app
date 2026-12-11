/**
 * Structured fields postgres-js attaches to its errors (SQLSTATE `code`,
 * `detail`, etc.). Drizzle wraps that error in a `DrizzleQueryError` whose
 * `.message` is a dump of the failing SQL + bound parameters — useless for
 * classification and actively misleading for substring matching (a bound
 * param containing "tool" once misrouted a deadlock as `tool_output_missing`,
 * see issue #200). The real signal lives on `.cause`.
 */
type SqlStateError = Error & {
  code: string;
  detail?: unknown;
  constraint_name?: unknown;
  table_name?: unknown;
};

const SQLSTATE_RE = /^[0-9A-Z]{5}$/;

/**
 * Walks an error's `cause` chain (bounded) looking for a SQLSTATE-carrying
 * error — the postgres-js error buried under Drizzle's query wrapper.
 */
export function findSqlStateError(error: unknown): SqlStateError | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    const code = (current as Error & { code?: unknown }).code;
    if (typeof code === "string" && SQLSTATE_RE.test(code)) {
      return current as SqlStateError;
    }
    current = current.cause;
  }
  return undefined;
}

/** SQLSTATE of the underlying database error, if there is one. */
export const findSqlStateCode = (error: unknown): string | undefined =>
  findSqlStateError(error)?.code;

const SQLSTATE_SLUGS: Record<string, string> = {
  "40P01": "deadlock_detected",
  "40001": "serialization_failure",
  "21000": "cardinality_violation",
  "23505": "unique_violation",
  "23503": "foreign_key_violation",
  "57014": "query_canceled",
};

/** Telemetry slug for a SQLSTATE — named for the common ones, generic otherwise. */
export const sqlStateToErrorCode = (code: string): string =>
  SQLSTATE_SLUGS[code] ?? `db_error_${code.toLowerCase()}`;

/**
 * Deadlocks and serialization failures are Postgres telling the client
 * "re-run the transaction", not "the data is bad" — the only two SQLSTATEs
 * where an automatic retry is the documented remedy.
 */
export const isTransientSqlState = (code: string): boolean =>
  code === "40P01" || code === "40001";

type RetryOptions = {
  attempts?: number;
  /** Base backoff in ms; grows linearly per attempt with jitter. */
  backoffMs?: number;
  /** Observe each retry (e.g. log it); this module stays logger-free. */
  onRetry?: (sqlState: string, attempt: number) => void;
};

/**
 * Re-runs a transaction-shaped operation when it fails with a transient
 * SQLSTATE (deadlock / serialization failure). Callers must pass an
 * idempotent operation — upserts and DO NOTHING inserts qualify.
 */
export async function retryOnTransientDbError<T>(
  run: () => Promise<T>,
  { attempts = 3, backoffMs = 50, onRetry }: RetryOptions = {},
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await run();
    } catch (error) {
      const code = findSqlStateCode(error);
      if (!code || !isTransientSqlState(code) || attempt === attempts) {
        throw error;
      }
      lastError = error;
      onRetry?.(code, attempt);
      await new Promise((resolve) =>
        setTimeout(resolve, backoffMs * attempt + Math.random() * backoffMs),
      );
    }
  }
  // Unreachable: the loop either returns or throws on the last attempt.
  throw lastError;
}
