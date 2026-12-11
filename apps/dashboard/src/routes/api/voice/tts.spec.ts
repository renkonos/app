import { describe, expect, it } from "bun:test";
import {
  createTtsProxyHandler,
  type FetchFn,
  type TtsProxyServices,
} from "./tts";

const config = { url: "http://tts-sidecar:80", token: "secret", voice: "alba" };

const post = (body: unknown): Request =>
  new Request("http://localhost/api/voice/tts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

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

const pcm = () =>
  new Response(new Uint8Array([1, 2, 3, 4]), {
    status: 200,
    headers: {
      "content-type": "application/octet-stream",
      "x-sample-rate": "24000",
    },
  });

const services = (over: Partial<TtsProxyServices>): TtsProxyServices => ({
  loadConfig: () => Promise.resolve(config),
  fetch: () => Promise.resolve(pcm()),
  getSessionUserId: () => Promise.resolve("test-user"),
  ...over,
});

describe("api.voice.tts proxy", () => {
  it("rejects an empty body at the boundary with 400", async () => {
    const res = await createTtsProxyHandler(services({}))({
      request: post({ text: "" }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 404 when no sidecar is configured", async () => {
    const res = await createTtsProxyHandler(
      services({ loadConfig: () => Promise.resolve(undefined) }),
    )({ request: post({ text: "hello" }) });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "tts_disabled" });
  });

  it("forwards the bearer token and default voice to the sidecar, never to the client", async () => {
    const fetcher = fakeFetch(() => pcm());
    const res = await createTtsProxyHandler(services({ fetch: fetcher.fetch }))(
      {
        request: post({ text: "hello" }),
      },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("x-sample-rate")).toBe("24000");

    const [call] = fetcher.calls;
    expect(call.input).toBe("http://tts-sidecar:80/tts");
    expect(call.init.headers).toMatchObject({ authorization: "Bearer secret" });
    expect(JSON.parse(call.init.body as string)).toEqual({
      text: "hello",
      voice: "alba",
    });

    // The token must not surface in the response the browser receives.
    expect(JSON.stringify([...res.headers.entries()])).not.toContain("secret");
  });

  it("prefers a caller-supplied voice over the configured default", async () => {
    const fetcher = fakeFetch(() => pcm());
    await createTtsProxyHandler(services({ fetch: fetcher.fetch }))({
      request: post({ text: "hello", voice: "marius" }),
    });
    expect(JSON.parse(fetcher.calls[0].init.body as string).voice).toBe(
      "marius",
    );
  });

  it("maps a sidecar 500 to a 502 without throwing", async () => {
    const res = await createTtsProxyHandler(
      services({
        fetch: () => Promise.resolve(new Response("boom", { status: 500 })),
      }),
    )({ request: post({ text: "hello" }) });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "tts_failed" });
  });

  it("maps an unreachable sidecar to a 502 without throwing", async () => {
    const res = await createTtsProxyHandler(
      services({ fetch: () => Promise.reject(new Error("ECONNREFUSED")) }),
    )({ request: post({ text: "hello" }) });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "tts_failed" });
  });
});
