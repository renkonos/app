/**
 * Typed failure codes for the web fetch / ingest pipeline. The dashboard
 * server fn pattern-matches on these to produce code-aware UX (friendly
 * copy, retry button visibility) without parsing error message strings.
 *
 * Definitions are stable; UI relies on the exact code values. Add new
 * codes additively (don't repurpose existing ones).
 */
export type WebFetchErrorCode =
  /** Network / DNS / non-2xx HTTP. Transient — retry may succeed. */
  | "fetch_failed"
  /** URL refused before any network call: invalid URL, disallowed scheme,
   *  hostname resolves to private / loopback address. Re-running with the
   *  same input will fail the same way. */
  | "forbidden"
  /** Server returned a content-type outside supported web extraction types
   *  (html/xhtml/pdf), e.g. image/json/binary. */
  | "not_html"
  /** Response body exceeds the configured size cap. */
  | "oversize"
  /** JSDOM / Readability couldn't extract readable content (page may be
   *  JS-only, paywalled, malformed, etc.). */
  | "parse_failed"
  /** Anything not recognised — should be rare, signals a gap in the
   *  classification. */
  | "unknown";

/**
 * Runtime companion to {@link WebFetchErrorCode} for membership checks
 * (e.g. normalizing a persisted `error_code` column back into the union).
 */
export const WEB_FETCH_ERROR_CODES = [
  "fetch_failed",
  "forbidden",
  "not_html",
  "oversize",
  "parse_failed",
  "unknown",
] as const satisfies readonly WebFetchErrorCode[];

/**
 * Default retryability by code: user-input / classification failures are
 * not retryable; only transient network (`fetch_failed`) defaults to true.
 */
export const WEB_FETCH_ERROR_RETRYABLE: Record<WebFetchErrorCode, boolean> = {
  fetch_failed: true,
  forbidden: false,
  not_html: false,
  oversize: false,
  parse_failed: false,
  unknown: false,
};

type WebFetchErrorOptions = { retryable?: boolean; cause?: unknown };
type CategorizedFetchError = {
  code: WebFetchErrorCode;
  message: string;
  retryable: boolean;
};

export class WebFetchError extends Error {
  readonly code: WebFetchErrorCode;
  readonly retryable: boolean;

  constructor(
    code: WebFetchErrorCode,
    message: string,
    options: WebFetchErrorOptions = {},
  ) {
    super(
      message,
      options.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "WebFetchError";
    this.code = code;
    this.retryable = options.retryable ?? WEB_FETCH_ERROR_RETRYABLE[code];
  }
}

/**
 * Categorize an arbitrary error from the fetch pipeline. If it's already a
 * WebFetchError we trust the code; otherwise we classify by best-effort
 * message inspection and mark `unknown`.
 *
 * Used by the dashboard server fn to convert the ResultAsync's terminal
 * Error into the structured DTO that the UI consumes.
 */
export function categorizeFetchError(err: unknown): CategorizedFetchError {
  if (err instanceof WebFetchError) {
    return { code: err.code, message: err.message, retryable: err.retryable };
  }
  const message = err instanceof Error ? err.message : String(err);
  return { code: "unknown", message, retryable: false };
}
