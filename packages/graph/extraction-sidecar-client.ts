import type { ResultAsync } from "@onrails/result";
import {
  createHttpClient,
  RPC_RETRY_METHODS,
  sharedCircuitRegistry,
} from "@renkonos/core";

/** One entity span as returned by the sidecar's GLiNER pass. */
export type SidecarEntity = {
  text: string;
  label: string;
  score: number;
  start: number;
  end: number;
};

/** One relation as returned by the sidecar's GLiREL pass. */
export type SidecarRelation = {
  from: string;
  to: string;
  label: string;
  score: number;
};

export type SidecarExtraction = {
  entities: SidecarEntity[];
  relations: SidecarRelation[];
};

export type ExtractOptions = {
  entityLabels: string[];
  relationLabels: string[];
  threshold?: number;
  signal?: AbortSignal;
};

/**
 * Client for the GLiNER+GLiREL extraction sidecar. Pluggable so the extraction
 * pipeline runs against the HTTP sidecar in production and a stub in tests; the
 * orchestrator treats any failure here as non-fatal and falls back to the LLM
 * extractor.
 */
export interface ExtractionSidecar {
  extract(
    text: string,
    options: ExtractOptions,
  ): ResultAsync<SidecarExtraction, Error>;
}

export interface HttpExtractionSidecarOptions {
  /** Base URL of the sidecar's `/extract` endpoint. No trailing slash. */
  baseUrl: string;
  /** Bearer token matching the sidecar's configured secret. */
  token: string;
  /** Model id to request; omit to let the sidecar use its default. */
  model?: string;
  /** Injectable for tests; defaults to `globalThis.fetch`. */
  fetchImpl?: typeof fetch;
}

/** Keep only well-formed rows so a partial sidecar response can't crash the map. */
const parseExtraction = (body: SidecarExtraction): SidecarExtraction => ({
  entities: (body?.entities ?? []).filter(
    (e): e is SidecarEntity =>
      typeof e?.text === "string" &&
      typeof e?.label === "string" &&
      typeof e?.score === "number",
  ),
  relations: (body?.relations ?? []).filter(
    (r): r is SidecarRelation =>
      typeof r?.from === "string" &&
      typeof r?.to === "string" &&
      typeof r?.label === "string" &&
      typeof r?.score === "number",
  ),
});

/**
 * Extraction sidecar backed by the `services/extraction-sidecar` HTTP service.
 * POSTs `{ text, entity_labels, relation_labels, threshold }` to `/extract`
 * and returns `{ entities, relations }`. Extraction is heavier than a rerank,
 * so the timeout is larger; a single retry covers transient blips.
 */
export class HttpExtractionSidecar implements ExtractionSidecar {
  readonly #model: string | undefined;
  readonly #http: ReturnType<typeof createHttpClient>;

  constructor(options: HttpExtractionSidecarOptions) {
    this.#model = options.model;
    this.#http = createHttpClient({
      baseUrl: options.baseUrl.replace(/\/+$/, ""),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${options.token}`,
      },
      fetchImpl: options.fetchImpl,
      timeoutMs: 30_000,
      // POST /extract creates nothing server-side, so a replay is free on a
      // self-hosted sidecar. Breaker keeps a down sidecar from spending the
      // full 30s timeout per document in a batch — extraction degrades to the
      // LLM path instead.
      retry: { retries: 1, retryDelayMs: 250, retryMethods: RPC_RETRY_METHODS },
      circuitBreaker: { registry: sharedCircuitRegistry() },
    });
  }

  extract(
    text: string,
    options: ExtractOptions,
  ): ResultAsync<SidecarExtraction, Error> {
    return this.#http
      .json<SidecarExtraction>("/extract", {
        method: "POST",
        body: JSON.stringify({
          text,
          entity_labels: options.entityLabels,
          relation_labels: options.relationLabels,
          ...(options.threshold !== undefined
            ? { threshold: options.threshold }
            : {}),
          ...(this.#model ? { model: this.#model } : {}),
        }),
        signal: options.signal,
      })
      .map(parseExtraction);
  }
}
