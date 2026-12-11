import { withTimeoutSignal } from "@renkonos/core";

/**
 * Minimal structural fetch signature — avoids depending on the runtime's
 * `preconnect`-bearing `typeof fetch` so the wrapper is easy to test with
 * plain stubs.
 */
export type FetchFn = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/**
 * Wrap a `fetch` so each request aborts after `timeoutMs`. A caller-supplied
 * signal still aborts early; the timeout is an upper bound on top of it. Used
 * for SDK clients (e.g. Ollama) that take a custom fetch but no timeout.
 *
 * Built on core's `withTimeoutSignal` for the combined signal, then layers
 * back the two things that primitive intentionally leaves out: a descriptive
 * timeout error, and forwarding the caller's own abort reason when that's
 * what actually fired.
 */
export function createTimeoutFetch(
  timeoutMs: number,
  baseFetch: FetchFn = fetch,
): typeof fetch {
  const wrapped: FetchFn = (input, init) => {
    const caller = init?.signal;
    const signal = withTimeoutSignal(caller, timeoutMs);

    return baseFetch(input, { ...init, signal }).catch((error) => {
      if (caller?.aborted) throw caller.reason;
      if (signal?.aborted) {
        throw new Error(`request timed out after ${timeoutMs}ms`);
      }
      throw error;
    });
  };
  // The structural FetchFn lacks the runtime's `preconnect`, which SDK clients
  // never call on an injected fetch — a single cast bridges to `typeof fetch`.
  return wrapped as typeof fetch;
}
