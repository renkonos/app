import type { ResultAsync } from "@onrails/result";
import {
  createHttpClient,
  RPC_RETRY_METHODS,
  sharedCircuitRegistry,
} from "@renkonos/core";

/** A query-document relevance score keyed by the document's input index. */
export type RerankScore = { index: number; score: number };

export interface RerankOptions {
  signal?: AbortSignal;
}

/**
 * Cross-encoder reranker: scores each document against the query in one
 * pass. Pluggable so the SearchService can be driven by the HTTP sidecar in
 * production and a stub in tests.
 */
export interface Reranker {
  rerank(
    query: string,
    documents: string[],
    options?: RerankOptions,
  ): ResultAsync<RerankScore[], Error>;
}

export interface HttpRerankerOptions {
  /** Base URL of the TEI-compatible `/rerank` sidecar. No trailing slash. */
  baseUrl: string;
  /** Bearer token matching the sidecar's configured secret. */
  token: string;
  /**
   * Model id to request. TEI binds its model at launch and ignores this, so
   * leave unset for TEI; set it for sidecars that expect a `model` field
   * (infinity, vLLM rerank).
   */
  model?: string;
  /** Injectable for tests; defaults to `globalThis.fetch`. */
  fetchImpl?: typeof fetch;
}

/** TEI returns a bare array; some compatible servers wrap it in `results`. */
type RerankResponse = RerankScore[] | { results: RerankScore[] };

const parseRerankResponse = (body: RerankResponse): RerankScore[] => {
  const rows = Array.isArray(body) ? body : body.results;
  return rows
    .filter(
      (r): r is RerankScore =>
        typeof r?.index === "number" && typeof r?.score === "number",
    )
    .map((r) => ({ index: r.index, score: r.score }));
};

/**
 * Reranker backed by a Hugging Face text-embeddings-inference (TEI)
 * `/rerank` endpoint, or any TEI-compatible sidecar (infinity, llama.cpp).
 * Request body is `{ query, texts }`; the response is `[{ index, score }]`
 * sorted by relevance. The SearchService treats any failure here as
 * non-fatal and falls back to the base hybrid ranking.
 */
export class HttpReranker implements Reranker {
  readonly #model: string | undefined;
  readonly #http: ReturnType<typeof createHttpClient>;

  constructor(options: HttpRerankerOptions) {
    this.#model = options.model;
    this.#http = createHttpClient({
      baseUrl: options.baseUrl.replace(/\/+$/, ""),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${options.token}`,
      },
      fetchImpl: options.fetchImpl,
      timeoutMs: 20_000,
      // POST /rerank is a stateless scoring call on a self-hosted sidecar.
      // Reranking sits on the query hot path, so a down sidecar must fail fast
      // into the unreranked ordering rather than add 20s to every search.
      retry: { retries: 1, retryDelayMs: 250, retryMethods: RPC_RETRY_METHODS },
      circuitBreaker: { registry: sharedCircuitRegistry() },
    });
  }

  rerank(
    query: string,
    documents: string[],
    options: RerankOptions = {},
  ): ResultAsync<RerankScore[], Error> {
    return this.#http
      .json<RerankResponse>("/rerank", {
        method: "POST",
        body: JSON.stringify({
          query,
          texts: documents,
          ...(this.#model ? { model: this.#model } : {}),
        }),
        signal: options.signal,
      })
      .map(parseRerankResponse);
  }
}
