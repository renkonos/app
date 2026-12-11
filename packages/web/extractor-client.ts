import { errAsync, fromSafePromise, ResultAsync } from "@onrails/result";
import {
  createHttpClient,
  RPC_RETRY_METHODS,
  sharedCircuitRegistry,
} from "@renkonos/core";
import { WebFetchError, type WebFetchErrorCode } from "./errors";
import type { WebPageContent } from "./index";

export interface WebFetcher {
  fetch(
    url: string,
    options?: WebFetchOptions,
  ): ResultAsync<WebPageContent, WebFetchError>;
}
type WebFetchOptions = { signal?: AbortSignal };

export interface WebExtractorClientOptions {
  /**
   * Base URL of the `apps/web-extractor` HTTP service. No trailing slash;
   * e.g. `http://web-extractor.railway.internal:4862`.
   */
  baseUrl: string;
  /** Shared secret matching the service's `WEB_EXTRACTOR_TOKEN`. */
  token: string;
  /**
   * Pass-through to the service: relax SSRF guard server-side. Off by
   * default; the dashboard inline path doesn't go through HTTP at all,
   * so leaving this `false` for the worker is the safe default.
   */
  allowPrivateAddresses?: boolean;
  /**
   * Cap on response body that the service applies before distilling.
   * Forwarded only when set; otherwise the service uses its own default.
   */
  maxBytes?: number;
  /** Injectable for tests; defaults to `globalThis.fetch`. */
  fetchImpl?: typeof fetch;
}

interface ExtractErrorBody {
  error: ExtractErrorPayload;
}
type ExtractErrorPayload = {
  code: WebFetchErrorCode;
  message: string;
  retryable: boolean;
};

const buildExtractRequestBody = (
  url: string,
  allowPrivateAddresses: boolean | undefined,
  maxBytes: number | undefined,
): Record<string, unknown> => {
  const body: Record<string, unknown> = { url };
  if (allowPrivateAddresses !== undefined || maxBytes !== undefined) {
    body.options = {
      ...(allowPrivateAddresses !== undefined && { allowPrivateAddresses }),
      ...(maxBytes !== undefined && { maxBytes }),
    };
  }
  return body;
};

const parseExtractorResponse = (
  res: Response,
): ResultAsync<WebPageContent, WebFetchError> => {
  if (res.ok) {
    return ResultAsync.fromPromise(
      res.json() as Promise<WebPageContent>,
      (e) =>
        new WebFetchError(
          "unknown",
          `web-extractor returned non-JSON success body: ${e instanceof Error ? e.message : String(e)}`,
          { cause: e },
        ),
    );
  }
  return fromSafePromise(
    res
      .json()
      .then((b) => b as ExtractErrorBody)
      .catch(
        () =>
          ({
            error: {
              code: "unknown" as const,
              message: `web-extractor HTTP ${res.status}`,
              retryable: res.status >= 500,
            },
          }) satisfies ExtractErrorBody,
      ),
  ).andThen((errBody) =>
    errAsync(
      new WebFetchError(errBody.error.code, errBody.error.message, {
        retryable: errBody.error.retryable,
      }),
    ),
  );
};

/**
 * Drop-in replacement for `WebFetcherService` that delegates Readability /
 * Turndown work to the `apps/web-extractor` HTTP sidecar.
 *
 * Surface matches `WebFetcher`, so callers (notably `IngestionService`)
 * don't care which implementation they're holding. Errors round-trip via
 * the service's structured error body and are reconstructed as
 * `WebFetchError` so dashboard categorisation stays identical to the
 * in-process path.
 */
export class WebExtractorClient implements WebFetcher {
  readonly #baseUrl: string;
  readonly #token: string;
  readonly #allowPrivateAddresses: boolean | undefined;
  readonly #maxBytes: number | undefined;
  readonly #http: ReturnType<typeof createHttpClient>;

  constructor(options: WebExtractorClientOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.#token = options.token;
    this.#allowPrivateAddresses = options.allowPrivateAddresses;
    this.#maxBytes = options.maxBytes;
    this.#http = createHttpClient({
      baseUrl: this.#baseUrl,
      headers: {
        "content-type": "application/json",
        "x-extractor-token": this.#token,
      },
      fetchImpl: options.fetchImpl,
      timeoutMs: 20_000,
      // POST /extract stores nothing in the extractor service; it re-fetches
      // and re-parses, so a replay is safe. Note the calls below pass
      // `throwHttpErrors: false` and read the status themselves, so retry and
      // the breaker only ever see transport failures here, not 5xx bodies.
      retry: { retries: 1, retryDelayMs: 250, retryMethods: RPC_RETRY_METHODS },
      circuitBreaker: { registry: sharedCircuitRegistry() },
    });
  }

  fetch(
    url: string,
    options: WebFetchOptions = {},
  ): ResultAsync<WebPageContent, WebFetchError> {
    return this.#http
      .request("/extract", {
        method: "POST",
        throwHttpErrors: false,
        body: JSON.stringify(
          buildExtractRequestBody(
            url,
            this.#allowPrivateAddresses,
            this.#maxBytes,
          ),
        ),
        signal: options.signal,
      })
      .mapErr(
        (e) =>
          new WebFetchError(
            "fetch_failed",
            `Failed to reach web-extractor at ${this.#baseUrl}: ${e.message}`,
            { retryable: true, cause: e },
          ),
      )
      .andThen(parseExtractorResponse);
  }
}
