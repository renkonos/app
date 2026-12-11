import { fromPromise, isErr } from "@onrails/result";
import { logger } from "@renkonos/core";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { json, parseJsonBody } from "~/server/http";
import { getSessionUserId } from "~/server/require-session";
import {
  loadTtsSidecarConfig,
  type TtsSidecarConfig,
} from "~/server/voice-sidecar";

// Bounded to keep a single utterance small; the client chunks assistant
// replies into sentences before calling this, so 4k is generous headroom.
const TtsBodySchema = z.object({
  text: z.string().min(1).max(4000),
  voice: z.string().min(1).optional(),
});

/** The subset of `fetch` the proxy uses — narrow so tests pass a plain fn. */
export type FetchFn = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Server-side seam for the TTS proxy. Production resolves the sidecar from
 * settings and uses the platform `fetch`; tests inject both without touching
 * module state or the network.
 */
export type TtsProxyServices = {
  loadConfig: () => Promise<TtsSidecarConfig | undefined>;
  fetch: FetchFn;
  getSessionUserId: (request: Request) => Promise<string | null>;
};

export const defaultTtsProxyServices: TtsProxyServices = {
  loadConfig: loadTtsSidecarConfig,
  fetch: (input, init) => fetch(input, init),
  getSessionUserId,
};

type RouteHandlerCtx = { request: Request };

/**
 * Proxies text → speech to the pocket-tts sidecar (#191). The browser posts
 * `{ text, voice? }` and gets back streamed raw PCM (sample rate in the
 * `X-Sample-Rate` header, forwarded from the sidecar); the sidecar bearer
 * token stays here and never reaches the client. Any failure is non-fatal to
 * the caller — the chat UI degrades to a muted state — so sidecar errors map
 * to a 502 with a small JSON body rather than a thrown response.
 */
export const createTtsProxyHandler = (services: TtsProxyServices) =>
  async function handle({ request }: RouteHandlerCtx): Promise<Response> {
    if (!(await services.getSessionUserId(request))) {
      return json(401, { error: "unauthenticated" });
    }
    const parsed = await parseJsonBody(request, TtsBodySchema);
    if (isErr(parsed)) return parsed.error;

    const config = await services.loadConfig();
    // Feature is off (no sidecar configured). The UI gates on the capability
    // flag, so this is only reachable via a direct/stale request.
    if (!config) return json(404, { error: "tts_disabled" });

    const upstream = await fromPromise(
      services.fetch(`${config.url.replace(/\/+$/, "")}/tts`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${config.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          text: parsed.value.text,
          voice: parsed.value.voice ?? config.voice,
        }),
      }),
      (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
    );

    if (isErr(upstream)) {
      logger.warn(
        { err: upstream.error.message },
        "api.voice.tts sidecar unreachable",
      );
      return json(502, { error: "tts_failed" });
    }
    if (!upstream.value.ok) {
      logger.warn(
        { status: upstream.value.status },
        "api.voice.tts sidecar error",
      );
      return json(502, { error: "tts_failed" });
    }

    // Stream the PCM straight through; no need to buffer it server-side.
    const sampleRate = upstream.value.headers.get("x-sample-rate");
    return new Response(upstream.value.body, {
      status: 200,
      headers: {
        "content-type":
          upstream.value.headers.get("content-type") ??
          "application/octet-stream",
        ...(sampleRate ? { "x-sample-rate": sampleRate } : {}),
        "cache-control": "no-store",
      },
    });
  };

export const Route = createFileRoute("/api/voice/tts")({
  server: {
    handlers: {
      POST: createTtsProxyHandler(defaultTtsProxyServices),
    },
  },
});
