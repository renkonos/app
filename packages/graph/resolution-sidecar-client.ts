import type { ResultAsync } from "@onrails/result";
import {
  createHttpClient,
  RPC_RETRY_METHODS,
  sharedCircuitRegistry,
} from "@renkonos/core";

/** One entity row pushed to the sidecar for linkage. */
export type SidecarEntityInput = {
  id: string;
  name: string;
  aliases: string[];
  type: string;
};

/** One scored candidate pair as returned by the Splink sidecar. */
export type SplinkPair = {
  aId: string;
  bId: string;
  matchProbability: number;
  explanation: string;
};

/** Wire shape of a `/candidates` pair (snake_case, matches `app.py`). */
type WirePair = {
  a_id: string;
  b_id: string;
  match_probability: number;
  explanation: string;
};

/** Wire shape of the `/candidates` response body. */
type WireResponse = { pairs?: WirePair[] };

export type CandidatesOptions = {
  threshold?: number;
  signal?: AbortSignal;
};

/**
 * Client for the Splink entity-resolution sidecar. Pluggable so `suggestMerges`
 * runs against the HTTP sidecar in production and a stub in tests; the caller
 * treats any failure here as non-fatal and simply omits the Splink candidates.
 */
export interface ResolutionSidecar {
  candidates(
    entities: SidecarEntityInput[],
    options?: CandidatesOptions,
  ): ResultAsync<SplinkPair[], Error>;
}

export interface HttpResolutionSidecarOptions {
  /** Base URL of the sidecar's `/candidates` endpoint. No trailing slash. */
  baseUrl: string;
  /** Bearer token matching the sidecar's configured secret. */
  token: string;
  /** Injectable for tests; defaults to `globalThis.fetch`. */
  fetchImpl?: typeof fetch;
}

/** Keep only well-formed rows so a partial sidecar response can't crash the map. */
const parseCandidates = (body: WireResponse): SplinkPair[] =>
  (body?.pairs ?? [])
    .filter(
      (p): p is WirePair =>
        typeof p?.a_id === "string" &&
        typeof p?.b_id === "string" &&
        typeof p?.match_probability === "number",
    )
    .map((p) => ({
      aId: p.a_id,
      bId: p.b_id,
      matchProbability: p.match_probability,
      explanation: typeof p.explanation === "string" ? p.explanation : "",
    }));

/**
 * Entity-resolution sidecar backed by the `services/resolution-sidecar` HTTP
 * service. POSTs `{ entities, threshold }` to `/candidates` and returns scored
 * Fellegi-Sunter pairs. Linkage is heavier than a rerank, so the timeout is
 * larger; a single retry covers transient blips.
 */
export class HttpResolutionSidecar implements ResolutionSidecar {
  readonly #http: ReturnType<typeof createHttpClient>;

  constructor(options: HttpResolutionSidecarOptions) {
    this.#http = createHttpClient({
      baseUrl: options.baseUrl.replace(/\/+$/, ""),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${options.token}`,
      },
      fetchImpl: options.fetchImpl,
      timeoutMs: 30_000,
      // POST /candidates is a pure scoring call on a self-hosted sidecar —
      // replay-safe, and fast-failing beats stalling merge suggestions for the
      // full timeout while the sidecar is down.
      retry: { retries: 1, retryDelayMs: 250, retryMethods: RPC_RETRY_METHODS },
      circuitBreaker: { registry: sharedCircuitRegistry() },
    });
  }

  candidates(
    entities: SidecarEntityInput[],
    options: CandidatesOptions = {},
  ): ResultAsync<SplinkPair[], Error> {
    return this.#http
      .json<WireResponse>("/candidates", {
        method: "POST",
        body: JSON.stringify({
          entities,
          ...(options.threshold !== undefined
            ? { threshold: options.threshold }
            : {}),
        }),
        signal: options.signal,
      })
      .map(parseCandidates);
  }
}
