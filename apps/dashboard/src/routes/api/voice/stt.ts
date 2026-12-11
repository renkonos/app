import { fromPromise, isErr } from "@onrails/result";
import { logger } from "@renkonos/core";
import { createFileRoute } from "@tanstack/react-router";
import { json } from "~/server/http";
import { getSessionUserId } from "~/server/require-session";
import {
  getSttSidecarUrls,
  loadSttSidecarConfig,
  type SttSidecarConfig,
} from "~/server/voice-sidecar";
import type { FetchFn } from "./tts";

// Push-to-talk clips are short; cap the upload so a stray large body can't be
// forwarded to the sidecar.
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

/**
 * Server-side seam for the STT proxy. Production resolves the sidecar from
 * settings and uses the platform `fetch`; tests inject both.
 */
export type SttProxyServices = {
  loadConfig: () => Promise<SttSidecarConfig | undefined>;
  fetch: FetchFn;
  getSessionUserId: (request: Request) => Promise<string | null>;
};

export const defaultSttProxyServices: SttProxyServices = {
  loadConfig: loadSttSidecarConfig,
  fetch: (input, init) => fetch(input, init),
  getSessionUserId,
};

type RouteHandlerCtx = { request: Request };

/**
 * Proxies a recorded audio clip to the whisper.cpp sidecar (#191) and returns
 * `{ text }`. The browser posts `multipart/form-data` with a `file` field; the
 * sidecar bearer token stays here. Failures are non-fatal to the composer, so
 * they map to a 502 with a small JSON body rather than throwing.
 */
export const createSttProxyHandler = (services: SttProxyServices) =>
  async function handle({ request }: RouteHandlerCtx): Promise<Response> {
    if (!(await services.getSessionUserId(request))) {
      return json(401, { error: "unauthenticated" });
    }
    const config = await services.loadConfig();
    if (!config) return json(404, { error: "stt_disabled" });

    const form = await fromPromise(request.formData(), () =>
      json(400, { error: "invalid_body" }),
    );
    if (isErr(form)) return form.error;

    const file = form.value.get("file");
    if (!(file instanceof Blob) || file.size === 0) {
      return json(400, { error: "missing_audio" });
    }
    if (file.size > MAX_AUDIO_BYTES) {
      return json(413, { error: "audio_too_large" });
    }

    const upstreamForm = new FormData();
    upstreamForm.append("file", file, "audio.webm");

    let upstreamResponse: Response | undefined;
    let upstreamError: Error | undefined;
    for (const sidecarUrl of getSttSidecarUrls(config)) {
      const upstream = await fromPromise(
        services.fetch(`${sidecarUrl}/stt`, {
          method: "POST",
          headers: { authorization: `Bearer ${config.token}` },
          body: upstreamForm,
        }),
        (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      );
      if (isErr(upstream)) {
        upstreamError = upstream.error;
        continue;
      }
      upstreamResponse = upstream.value;
      break;
    }

    if (!upstreamResponse) {
      logger.warn(
        { err: upstreamError?.message ?? "no response" },
        "api.voice.stt sidecar unreachable",
      );
      return json(502, { error: "stt_failed" });
    }

    if (!upstreamResponse.ok) {
      logger.warn(
        { status: upstreamResponse.status },
        "api.voice.stt sidecar error",
      );
      return json(502, { error: "stt_failed" });
    }

    const transcript = await fromPromise(
      upstreamResponse.json() as Promise<{ text?: unknown }>,
      () => json(502, { error: "stt_failed" }),
    );
    if (isErr(transcript)) return transcript.error;

    const text =
      typeof transcript.value.text === "string" ? transcript.value.text : "";
    return json(200, { text });
  };

export const Route = createFileRoute("/api/voice/stt")({
  server: {
    handlers: {
      POST: createSttProxyHandler(defaultSttProxyServices),
    },
  },
});
