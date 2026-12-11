import type { Settings } from "@renkonos/core";

/**
 * The sidecar's CDP endpoint with its auth token attached. browserless takes
 * `TOKEN` as a `token` query param and rejects an unauthenticated upgrade with
 * 401 — an open CDP endpoint on the shared network would let anything else on
 * it drive the browser.
 *
 * Pure string work, kept apart from the connect: this is unit-testable, the
 * connect needs a live sidecar.
 */
export const buildCdpEndpoint = (
  config: Pick<Settings["browser"], "cdpEndpoint" | "cdpToken">,
): string => {
  if (config.cdpEndpoint === undefined) {
    throw new Error("buildCdpEndpoint called without a cdpEndpoint");
  }

  const url = new URL(config.cdpEndpoint);
  if (config.cdpToken !== undefined) {
    url.searchParams.set("token", config.cdpToken);
  }
  return url.toString();
};

/**
 * A sidecar still booting refuses the socket outright, and compose can order
 * startup but not wait for browserless to be ready — so the first connect
 * losing that race must retry rather than fail the caller's tool call.
 */
export const CDP_MAX_RETRIES = 5;
export const CDP_RETRY_DELAY_MS = 1_000;
