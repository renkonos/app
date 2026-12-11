import {
  err,
  errAsync,
  fromSafePromise,
  ok,
  okAsync,
  type Result,
  type ResultAsync,
} from "@onrails/result";
import {
  type CircuitBreakerConfig,
  CircuitOpenError,
  type CircuitRegistry,
  circuitKey,
  createCircuitRegistry,
} from "./circuit-breaker";
import { asyncAfter, tryAsync } from "./result-async";

export type HttpMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "HEAD"
  | "OPTIONS";

type HttpHeaders =
  | Record<string, string | readonly string[]>
  | string[][]
  | Headers;

type RetryOptions = {
  retries?: number;
  /** Base backoff delay (ms); grows exponentially with full jitter per attempt. */
  retryDelayMs?: number;
  /** Upper bound (ms) on any single backoff delay, incl. a server Retry-After. */
  maxDelayMs?: number;
  retryOnStatus?: number[];
  retryMethods?: HttpMethod[];
  /**
   * Retry transient network/timeout errors (fetch rejections), not just
   * retryable HTTP statuses. Applies only to retryable methods and never when
   * the caller's own signal aborted. Defaults to true.
   */
  retryOnNetworkError?: boolean;
};

type ResolvedRetryOptions = {
  retries: number;
  retryDelayMs: number;
  maxDelayMs: number;
  retryOnStatus: number[];
  retryMethods: HttpMethod[];
  retryOnNetworkError: boolean;
};

/**
 * Breaker wiring for a client. Off unless requested: a general-purpose client
 * shouldn't start refusing requests because a config default changed. Pass
 * `registry` to share one circuit across clients built per request (e.g. the
 * model-catalog probes), otherwise the client owns its own.
 */
type CircuitBreakerClientOptions = CircuitBreakerConfig & {
  registry?: CircuitRegistry;
};

export type HttpClientOptions = {
  baseUrl?: string;
  headers?: HttpHeaders;
  timeoutMs?: number;
  retry?: RetryOptions;
  fetchImpl?: typeof fetch;
  circuitBreaker?: CircuitBreakerClientOptions;
};

export type HttpRequestOptions = Omit<RequestInit, "method"> & {
  method?: HttpMethod;
  timeoutMs?: number;
  retry?: RetryOptions;
  throwHttpErrors?: boolean;
};
type HttpErrorParams = {
  status: number;
  statusText: string;
  url: string;
  body: string;
};
type CanRetryReason = { kind: "status"; status: number } | { kind: "network" };

type CanRetryParams = {
  attempt: number;
  method: HttpMethod;
  retry: ResolvedRetryOptions;
  reason: CanRetryReason;
};

export class HttpError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly url: string;
  readonly body: string;

  constructor(params: HttpErrorParams) {
    super(`HTTP ${params.status} ${params.statusText} for ${params.url}`);
    this.name = "HttpError";
    this.status = params.status;
    this.statusText = params.statusText;
    this.url = params.url;
    this.body = params.body;
  }
}

const DEFAULT_RETRY_STATUS = [408, 429, 500, 502, 503, 504];
export const DEFAULT_RETRY_METHODS: HttpMethod[] = ["GET", "HEAD", "OPTIONS"];

/**
 * Retry set for POST-shaped read-only RPCs — completions, embeddings, rerank,
 * extraction, resolution, search. These POST only because the payload doesn't
 * fit a query string; they create no server-side resource, so replaying one is
 * safe. Opt in per client; never the default, since a POST is non-idempotent
 * in general.
 */
export const RPC_RETRY_METHODS: HttpMethod[] = [
  ...DEFAULT_RETRY_METHODS,
  "POST",
];

function joinUrl(baseUrl: string | undefined, path: string): string {
  if (!baseUrl) return path;
  if (/^https?:\/\//.test(path)) return path;
  const base = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return `${base}${suffix}`;
}

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Normalizes any supported header input shape into `[key, value]` pairs. */
function toHeaderPairs(
  headers: HttpHeaders,
): Iterable<[string, string | readonly string[]]> {
  if (Array.isArray(headers)) return headers as [string, string][];
  if (headers instanceof Headers) return headers.entries();
  return Object.entries(headers);
}

function toHeaderObject(
  headers: HttpHeaders | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [key, value] of toHeaderPairs(headers)) {
    if (!key || !value) continue;
    out[key] = typeof value === "string" ? value : value.join(", ");
  }
  return out;
}

const mergeHeaders = (
  a: HttpHeaders | undefined,
  b: HttpHeaders | undefined,
) => ({
  ...toHeaderObject(a),
  ...toHeaderObject(b),
});

const resolveRetryOptions = (
  defaults: HttpClientOptions,
  options: HttpRequestOptions,
): ResolvedRetryOptions => ({
  retries: options.retry?.retries ?? defaults.retry?.retries ?? 0,
  retryDelayMs:
    options.retry?.retryDelayMs ?? defaults.retry?.retryDelayMs ?? 250,
  maxDelayMs: options.retry?.maxDelayMs ?? defaults.retry?.maxDelayMs ?? 10_000,
  retryOnNetworkError:
    options.retry?.retryOnNetworkError ??
    defaults.retry?.retryOnNetworkError ??
    true,
  retryOnStatus:
    options.retry?.retryOnStatus ??
    defaults.retry?.retryOnStatus ??
    DEFAULT_RETRY_STATUS,
  retryMethods:
    options.retry?.retryMethods ??
    defaults.retry?.retryMethods ??
    DEFAULT_RETRY_METHODS,
});

const canRetry = (params: CanRetryParams): boolean => {
  const { attempt, method, retry, reason } = params;
  if (attempt > retry.retries) return false;
  if (!retry.retryMethods.includes(method)) return false;
  return reason.kind === "network"
    ? retry.retryOnNetworkError
    : retry.retryOnStatus.includes(reason.status);
};

/**
 * Parses a `Retry-After` header into milliseconds. Supports both forms: a
 * delta-seconds integer and an HTTP-date. Returns null when absent or
 * unparseable so the caller falls back to exponential backoff. `nowMs` is
 * injected (not read internally) so the date branch stays pure/testable.
 */
export function parseRetryAfter(
  value: string | null | undefined,
  nowMs: number,
): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const dateMs = Date.parse(trimmed);
  return Number.isNaN(dateMs) ? null : Math.max(0, dateMs - nowMs);
}

/**
 * Delay before the next retry. A server-provided `Retry-After` wins (capped at
 * maxMs); otherwise exponential backoff with full jitter — random in
 * [0, min(base * 2^(attempt-1), maxMs)] — to spread retries and avoid
 * thundering-herd alignment across concurrent callers. `random` is injectable
 * for deterministic tests.
 */
export type RetryDelayParams = {
  attempt: number;
  baseMs: number;
  maxMs: number;
  retryAfterMs?: number | null;
  random?: () => number;
};

export function computeRetryDelay(params: RetryDelayParams): number {
  const { attempt, baseMs, maxMs, retryAfterMs } = params;
  if (retryAfterMs != null) return Math.min(retryAfterMs, maxMs);
  const ceiling = Math.min(baseMs * 2 ** (attempt - 1), maxMs);
  return (params.random ?? Math.random)() * ceiling;
}

/**
 * Combine a caller-provided signal with a timeout into a single signal that
 * aborts on whichever fires first. Returns the caller signal unchanged (or
 * undefined) when no positive `timeoutMs` is given. Callers needing to
 * distinguish "timed out" from "caller aborted" — or to attach a custom
 * abort reason — must inspect the caller signal themselves; the combined
 * signal's abort carries no reason of its own.
 */
export function withTimeoutSignal(
  signal: AbortSignal | null | undefined,
  timeoutMs: number | undefined,
): AbortSignal | undefined {
  if (!timeoutMs || timeoutMs <= 0) return signal ?? undefined;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  // A request that settles normally never aborts, so this timer is the
  // only cleanup path — left ref'd, it holds a one-shot CLI process open
  // for up to `timeoutMs` after all work is done.
  timeout.unref?.();

  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", () => controller.abort(), { once: true });
  controller.signal.addEventListener("abort", () => clearTimeout(timeout), {
    once: true,
  });

  return controller.signal;
}

/**
 * Resolves a sidecar/reranker client: an injected instance (tests) always
 * wins; otherwise `build` constructs one from the settings block when
 * configured. Returns undefined when neither is present, so callers fall
 * back to their non-sidecar path unchanged.
 */
export const resolveSidecarClient = <TClient, TConfig>(
  injected: TClient | undefined,
  config: TConfig | undefined,
  build: (config: TConfig) => TClient,
): TClient | undefined => injected ?? (config ? build(config) : undefined);

/**
 * Counts against the breaker only when the host itself looks unhealthy: a
 * transient network/timeout failure, or a response whose status the caller
 * declared retryable. A non-retryable 4xx means the host answered — the
 * request was wrong, not the provider — and a caller-cancelled request or an
 * already-open circuit says nothing about health either way.
 */
const isBreakerFailure = (params: BreakerFailureParams): boolean => {
  const { error, retry, signal } = params;
  if (error instanceof CircuitOpenError) return false;
  if (signal?.aborted) return false;
  if (error instanceof HttpError)
    return retry.retryOnStatus.includes(error.status);
  return true;
};

type BreakerFailureParams = {
  error: Error;
  retry: ResolvedRetryOptions;
  signal: AbortSignal | null | undefined;
};

const resolveRegistry = (
  options: CircuitBreakerClientOptions | undefined,
): CircuitRegistry | undefined =>
  !options ? undefined : (options.registry ?? createCircuitRegistry(options));

type AdmitRequestParams = {
  breaker: CircuitRegistry | undefined;
  key: string;
  url: string;
};

/**
 * Admission as a two-track value: `ok` means "go make the call" (no breaker
 * configured, or the circuit permitted it), `err` short-circuits the whole
 * pipeline with the fast-fail error. Keeps the request path a single railway
 * instead of an early return before it.
 */
const admitRequest = (
  params: AdmitRequestParams,
): Result<void, CircuitOpenError> => {
  const decision = params.breaker?.admit(params.key);
  return decision?.kind !== "reject"
    ? ok(undefined)
    : err(
        new CircuitOpenError({
          key: params.key,
          url: params.url,
          retryAfterMs: decision.retryAfterMs,
        }),
      );
};

export function createHttpClient(defaults: HttpClientOptions = {}) {
  const fetchImpl = defaults.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const breaker = resolveRegistry(defaults.circuitBreaker);

  const request = (
    path: string,
    options: HttpRequestOptions = {},
  ): ResultAsync<Response, Error> => {
    const method = options.method ?? "GET";
    const throwHttpErrors = options.throwHttpErrors ?? true;
    const retry = resolveRetryOptions(defaults, options);
    const url = joinUrl(defaults.baseUrl, path);
    const timeoutMs = options.timeoutMs ?? defaults.timeoutMs;
    const requestInit: RequestInit = {
      ...options,
      method,
      headers: mergeHeaders(defaults.headers, options.headers),
    };

    // Breaker admission runs before the retry loop, so an open circuit costs
    // neither a connection nor any of the retry/timeout budget.
    const key = circuitKey(url);

    return asyncAfter(admitRequest({ breaker, key, url }), () =>
      attemptRequest({
        fetchImpl,
        url,
        requestInit,
        method,
        throwHttpErrors,
        retry,
        signal: options.signal,
        timeoutMs,
        attempt: 1,
      }),
    )
      .tap(() => breaker?.recordSuccess(key))
      .tapErr((error) => {
        if (isBreakerFailure({ error, retry, signal: options.signal })) {
          breaker?.recordFailure(key);
        }
      });
  };

  const json = <T>(
    path: string,
    options: HttpRequestOptions = {},
  ): ResultAsync<T, Error> =>
    request(path, options).andThen((response) =>
      tryAsync(response.json() as Promise<T>),
    );

  return {
    request,
    json,
  };
}

type AttemptParams = {
  fetchImpl: typeof fetch;
  url: string;
  requestInit: RequestInit;
  method: HttpMethod;
  throwHttpErrors: boolean;
  retry: ResolvedRetryOptions;
  signal: AbortSignal | null | undefined;
  timeoutMs: number | undefined;
  attempt: number;
};

type AttemptOutcome =
  | { kind: "response"; response: Response }
  | { kind: "network-error"; error: Error };

// Transient network/timeout failure. Never retry a caller-cancelled request —
// only our internal timeout or a real network error.
const shouldRetryNetworkError = (params: AttemptParams): boolean =>
  !params.signal?.aborted &&
  canRetry({
    attempt: params.attempt,
    method: params.method,
    retry: params.retry,
    reason: { kind: "network" },
  });

const isPassthroughResponse = (
  response: Response,
  throwHttpErrors: boolean,
): boolean => response.ok || !throwHttpErrors;

const shouldRetryResponse = (
  params: AttemptParams,
  response: Response,
): boolean =>
  canRetry({
    attempt: params.attempt,
    method: params.method,
    retry: params.retry,
    reason: { kind: "status", status: response.status },
  });

function attemptRequest(params: AttemptParams): ResultAsync<Response, Error> {
  const retryWith = (
    retryAfterMs: number | null,
  ): ResultAsync<Response, Error> =>
    fromSafePromise(
      wait(
        computeRetryDelay({
          attempt: params.attempt,
          baseMs: params.retry.retryDelayMs,
          maxMs: params.retry.maxDelayMs,
          retryAfterMs,
        }),
      ),
    ).andThen(() => attemptRequest({ ...params, attempt: params.attempt + 1 }));

  const handleNetworkError = (error: Error): ResultAsync<Response, Error> =>
    shouldRetryNetworkError(params) ? retryWith(null) : errAsync(error);

  const handleResponse = (response: Response): ResultAsync<Response, Error> => {
    if (isPassthroughResponse(response, params.throwHttpErrors)) {
      return okAsync(response);
    }

    if (shouldRetryResponse(params, response)) {
      return retryWith(
        parseRetryAfter(response.headers.get("retry-after"), Date.now()),
      );
    }

    return tryAsync(response.text()).andThen((body) =>
      errAsync(
        new HttpError({
          status: response.status,
          statusText: response.statusText,
          url: params.url,
          body,
        }),
      ),
    );
  };

  // Convert the fetch rejection into an ok-tracked outcome so the retry
  // decision is made in one place. A recursive attempt's eventual error then
  // flows out through the final `andThen` untouched — no outer `orElse`
  // re-catches it, so attempts can't be double-counted.
  return tryAsync(
    params.fetchImpl(params.url, {
      ...params.requestInit,
      signal: withTimeoutSignal(params.signal, params.timeoutMs),
    }),
  )
    .map((response): AttemptOutcome => ({ kind: "response", response }))
    .orElse((error) =>
      okAsync<AttemptOutcome, Error>({ kind: "network-error", error }),
    )
    .andThen(
      (outcome): ResultAsync<Response, Error> =>
        outcome.kind === "network-error"
          ? handleNetworkError(outcome.error)
          : handleResponse(outcome.response),
    );
}
