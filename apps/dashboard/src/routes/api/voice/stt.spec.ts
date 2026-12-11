import { describe, expect, it } from "bun:test";
import { createSttProxyHandler, type SttProxyServices } from "./stt";
import type { FetchFn } from "./tts";

const config = { url: "http://stt-sidecar:80", token: "secret" };

const upload = (blob: Blob | null): Request => {
  const form = new FormData();
  if (blob) form.append("file", blob, "audio.webm");
  return new Request("http://localhost/api/voice/stt", {
    method: "POST",
    body: form,
  });
};

const audio = (bytes = 8) =>
  new Blob([new Uint8Array(bytes)], { type: "audio/webm" });

function fakeFetch(impl: (input: string, init: RequestInit) => Response): {
  fetch: FetchFn;
  calls: Array<{ input: string; init: RequestInit }>;
} {
  const calls: Array<{ input: string; init: RequestInit }> = [];
  return {
    calls,
    fetch: (input, init) => {
      calls.push({ input, init });
      return Promise.resolve(impl(input, init));
    },
  };
}

const transcript = (text: string) =>
  new Response(JSON.stringify({ text }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const services = (over: Partial<SttProxyServices>): SttProxyServices => ({
  loadConfig: () => Promise.resolve(config),
  fetch: () => Promise.resolve(transcript("hello there")),
  getSessionUserId: () => Promise.resolve("test-user"),
  ...over,
});

describe("api.voice.stt proxy", () => {
  it("returns 404 when no sidecar is configured", async () => {
    const res = await createSttProxyHandler(
      services({ loadConfig: () => Promise.resolve(undefined) }),
    )({ request: upload(audio()) });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "stt_disabled" });
  });

  it("rejects a request with no audio at the boundary", async () => {
    const res = await createSttProxyHandler(services({}))({
      request: upload(null),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "missing_audio" });
  });

  it("forwards the bearer token and returns the transcript", async () => {
    const fetcher = fakeFetch(() => transcript("the transcript"));
    const res = await createSttProxyHandler(services({ fetch: fetcher.fetch }))(
      {
        request: upload(audio()),
      },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: "the transcript" });

    const [call] = fetcher.calls;
    expect(call.input).toBe("http://stt-sidecar:80/stt");
    expect(call.init.headers).toMatchObject({ authorization: "Bearer secret" });
    expect(call.init.body).toBeInstanceOf(FormData);
  });

  it("maps a sidecar error to a 502 without throwing", async () => {
    const res = await createSttProxyHandler(
      services({
        fetch: () => Promise.resolve(new Response("boom", { status: 500 })),
      }),
    )({ request: upload(audio()) });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "stt_failed" });
  });

  it("falls back to the published host sidecar when compose DNS is unavailable", async () => {
    const fetcher = fakeFetch(() => transcript("fallback transcript"));
    let attempts = 0;
    const res = await createSttProxyHandler(
      services({
        fetch: (input, init) => {
          attempts += 1;
          return attempts === 1
            ? Promise.reject(new Error("ENOTFOUND"))
            : fetcher.fetch(input, init);
        },
      }),
    )({ request: upload(audio()) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: "fallback transcript" });
    expect(fetcher.calls[0]?.input).toBe("http://localhost:8089/stt");
  });

  it("maps an unreachable sidecar to a 502 without throwing", async () => {
    const res = await createSttProxyHandler(
      services({ fetch: () => Promise.reject(new Error("ECONNREFUSED")) }),
    )({ request: upload(audio()) });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "stt_failed" });
  });
});
