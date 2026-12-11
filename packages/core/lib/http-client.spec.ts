import { describe, expect, test } from "bun:test";
import { isErr, isOk } from "@onrails/result";
import { createCircuitRegistry, isCircuitOpenError } from "./circuit-breaker";
import {
  computeRetryDelay,
  createHttpClient,
  parseRetryAfter,
  RPC_RETRY_METHODS,
} from "./http-client";

/** Mutable fake clock; tests advance `ms` between breaker calls. */
type TestClock = { ms: number };
/** Call counter shared with a stub fetch. */
type FetchCounter = { calls: number };

describe("parseRetryAfter", () => {
  test("parses delta-seconds into milliseconds", () => {
    expect(parseRetryAfter("2", 0)).toBe(2000);
    expect(parseRetryAfter("  5 ", 0)).toBe(5000);
  });

  test("parses an HTTP-date relative to now", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    const after = new Date(now + 3000).toUTCString();
    expect(parseRetryAfter(after, now)).toBe(3000);
  });

  test("never returns a negative delay for a past date", () => {
    const now = Date.parse("2026-01-01T00:00:10Z");
    const past = new Date(now - 5000).toUTCString();
    expect(parseRetryAfter(past, now)).toBe(0);
  });

  test("returns null for absent or unparseable values", () => {
    expect(parseRetryAfter(null, 0)).toBeNull();
    expect(parseRetryAfter("", 0)).toBeNull();
    expect(parseRetryAfter("soon", 0)).toBeNull();
  });
});

describe("computeRetryDelay", () => {
  const random = () => 1; // full-ceiling, deterministic

  test("grows exponentially with attempt number", () => {
    expect(
      computeRetryDelay({ attempt: 1, baseMs: 100, maxMs: 9999, random }),
    ).toBe(100);
    expect(
      computeRetryDelay({ attempt: 2, baseMs: 100, maxMs: 9999, random }),
    ).toBe(200);
    expect(
      computeRetryDelay({ attempt: 3, baseMs: 100, maxMs: 9999, random }),
    ).toBe(400);
  });

  test("caps the backoff ceiling at maxMs", () => {
    expect(
      computeRetryDelay({ attempt: 10, baseMs: 100, maxMs: 500, random }),
    ).toBe(500);
  });

  test("applies full jitter within [0, ceiling]", () => {
    expect(
      computeRetryDelay({
        attempt: 2,
        baseMs: 100,
        maxMs: 9999,
        random: () => 0,
      }),
    ).toBe(0);
    expect(
      computeRetryDelay({
        attempt: 2,
        baseMs: 100,
        maxMs: 9999,
        random: () => 0.5,
      }),
    ).toBe(100);
  });

  test("honors Retry-After over backoff, capped at maxMs", () => {
    expect(
      computeRetryDelay({
        attempt: 5,
        baseMs: 100,
        maxMs: 9999,
        retryAfterMs: 3000,
      }),
    ).toBe(3000);
    expect(
      computeRetryDelay({
        attempt: 1,
        baseMs: 100,
        maxMs: 2000,
        retryAfterMs: 9000,
      }),
    ).toBe(2000);
  });
});

describe("createHttpClient retry", () => {
  const okResponse = () => new Response("ok", { status: 200 });

  test("retries a transient network error on a retryable method", async () => {
    let calls = 0;
    const fetchImpl = (() => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error("ECONNRESET"))
        : Promise.resolve(okResponse());
    }) as unknown as typeof fetch;
    const client = createHttpClient({
      baseUrl: "http://x",
      fetchImpl,
      retry: { retries: 2, retryDelayMs: 1, maxDelayMs: 2 },
    });

    const res = await client.request("/y");
    expect(isOk(res)).toBe(true);
    expect(calls).toBe(2);
  });

  test("does not retry a network error on a non-idempotent method", async () => {
    let calls = 0;
    const fetchImpl = (() => {
      calls += 1;
      return Promise.reject(new Error("ECONNRESET"));
    }) as unknown as typeof fetch;
    const client = createHttpClient({
      baseUrl: "http://x",
      fetchImpl,
      retry: { retries: 2, retryDelayMs: 1, maxDelayMs: 2 },
    });

    const res = await client.request("/y", { method: "POST" });
    expect(isErr(res)).toBe(true);
    expect(calls).toBe(1);
  });

  test("does not retry network errors when retryOnNetworkError is false", async () => {
    let calls = 0;
    const fetchImpl = (() => {
      calls += 1;
      return Promise.reject(new Error("ECONNRESET"));
    }) as unknown as typeof fetch;
    const client = createHttpClient({
      baseUrl: "http://x",
      fetchImpl,
      retry: { retries: 2, retryDelayMs: 1, retryOnNetworkError: false },
    });

    const res = await client.request("/y");
    expect(isErr(res)).toBe(true);
    expect(calls).toBe(1);
  });

  test("does not retry a caller-aborted request", async () => {
    let calls = 0;
    const fetchImpl = (() => {
      calls += 1;
      return Promise.reject(new Error("aborted"));
    }) as unknown as typeof fetch;
    const client = createHttpClient({
      baseUrl: "http://x",
      fetchImpl,
      retry: { retries: 2, retryDelayMs: 1 },
    });
    const controller = new AbortController();
    controller.abort();

    const res = await client.request("/y", { signal: controller.signal });
    expect(isErr(res)).toBe(true);
    expect(calls).toBe(1);
  });

  test("retries a retryable HTTP status then succeeds", async () => {
    let calls = 0;
    const fetchImpl = (() => {
      calls += 1;
      return Promise.resolve(
        calls === 1 ? new Response("busy", { status: 503 }) : okResponse(),
      );
    }) as unknown as typeof fetch;
    const client = createHttpClient({
      baseUrl: "http://x",
      fetchImpl,
      retry: { retries: 2, retryDelayMs: 1, maxDelayMs: 2 },
    });

    const res = await client.request("/y");
    expect(isOk(res)).toBe(true);
    expect(calls).toBe(2);
  });

  test("retries a POST when the client opts into the RPC retry set", async () => {
    let calls = 0;
    const fetchImpl = (() => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error("ECONNRESET"))
        : Promise.resolve(okResponse());
    }) as unknown as typeof fetch;
    const client = createHttpClient({
      baseUrl: "http://x",
      fetchImpl,
      retry: {
        retries: 2,
        retryDelayMs: 1,
        maxDelayMs: 2,
        retryMethods: RPC_RETRY_METHODS,
      },
    });

    const res = await client.request("/y", { method: "POST" });
    expect(isOk(res)).toBe(true);
    expect(calls).toBe(2);
  });
});

describe("createHttpClient circuit breaker", () => {
  const okResponse = () => new Response("ok", { status: 200 });

  const failingFetch = (counter: FetchCounter) =>
    (() => {
      counter.calls += 1;
      return Promise.reject(new Error("ECONNREFUSED"));
    }) as unknown as typeof fetch;

  const clientWith = (
    fetchImpl: typeof fetch,
    clock: TestClock,
    registry = createCircuitRegistry({
      failureThreshold: 2,
      resetTimeoutMs: 1_000,
      now: () => clock.ms,
    }),
  ) => ({
    registry,
    client: createHttpClient({
      baseUrl: "http://x",
      fetchImpl,
      circuitBreaker: { registry },
    }),
  });

  test("is off unless configured", async () => {
    const counter = { calls: 0 };
    const client = createHttpClient({
      baseUrl: "http://x",
      fetchImpl: failingFetch(counter),
    });

    for (let i = 0; i < 5; i += 1) await client.request("/y");
    expect(counter.calls).toBe(5);
  });

  test("fails fast without touching the network once open", async () => {
    const counter = { calls: 0 };
    const clock = { ms: 0 };
    const { client } = clientWith(failingFetch(counter), clock);

    await client.request("/y");
    await client.request("/y");
    expect(counter.calls).toBe(2);

    const res = await client.request("/y");
    expect(isErr(res)).toBe(true);
    expect(isCircuitOpenError(isErr(res) ? res.error : null)).toBe(true);
    expect(counter.calls).toBe(2);
  });

  test("half-open trial success closes the circuit", async () => {
    let calls = 0;
    const clock = { ms: 0 };
    const fetchImpl = (() => {
      calls += 1;
      return calls <= 2
        ? Promise.reject(new Error("ECONNREFUSED"))
        : Promise.resolve(okResponse());
    }) as unknown as typeof fetch;
    const { client, registry } = clientWith(fetchImpl, clock);

    await client.request("/y");
    await client.request("/y");
    clock.ms = 1_000;

    const trial = await client.request("/y");
    expect(isOk(trial)).toBe(true);
    expect(registry.stateOf("http://x")).toEqual({
      kind: "closed",
      failures: 0,
    });
    expect(isOk(await client.request("/y"))).toBe(true);
  });

  test("half-open trial failure re-opens the circuit", async () => {
    const counter = { calls: 0 };
    const clock = { ms: 0 };
    const { client, registry } = clientWith(failingFetch(counter), clock);

    await client.request("/y");
    await client.request("/y");
    clock.ms = 1_000;
    await client.request("/y");

    expect(counter.calls).toBe(3);
    expect(registry.stateOf("http://x")).toEqual({
      kind: "open",
      openedAtMs: 1_000,
    });

    const res = await client.request("/y");
    expect(isCircuitOpenError(isErr(res) ? res.error : null)).toBe(true);
    expect(counter.calls).toBe(3);
  });

  test("a non-retryable 4xx does not count toward opening", async () => {
    const fetchImpl = (() =>
      Promise.resolve(
        new Response("bad", { status: 400 }),
      )) as unknown as typeof fetch;
    const clock = { ms: 0 };
    const { client, registry } = clientWith(fetchImpl, clock);

    await client.request("/y");
    await client.request("/y");
    await client.request("/y");

    expect(registry.stateOf("http://x")).toEqual({
      kind: "closed",
      failures: 0,
    });
  });

  test("a retryable status counts toward opening", async () => {
    const fetchImpl = (() =>
      Promise.resolve(
        new Response("busy", { status: 503 }),
      )) as unknown as typeof fetch;
    const clock = { ms: 0 };
    const { client, registry } = clientWith(fetchImpl, clock);

    await client.request("/y");
    await client.request("/y");

    expect(registry.stateOf("http://x").kind).toBe("open");
  });

  test("a caller-aborted request does not count toward opening", async () => {
    const counter = { calls: 0 };
    const clock = { ms: 0 };
    const { client, registry } = clientWith(failingFetch(counter), clock);
    const controller = new AbortController();
    controller.abort();

    await client.request("/y", { signal: controller.signal });
    await client.request("/y", { signal: controller.signal });

    expect(registry.stateOf("http://x")).toEqual({
      kind: "closed",
      failures: 0,
    });
  });

  test("a shared registry trips one circuit across per-request clients", async () => {
    const counter = { calls: 0 };
    const clock = { ms: 0 };
    const registry = createCircuitRegistry({
      failureThreshold: 2,
      resetTimeoutMs: 1_000,
      now: () => clock.ms,
    });
    const build = () =>
      createHttpClient({
        baseUrl: "http://x",
        fetchImpl: failingFetch(counter),
        circuitBreaker: { registry },
      });

    await build().request("/y");
    await build().request("/y");
    const res = await build().request("/y");

    expect(isCircuitOpenError(isErr(res) ? res.error : null)).toBe(true);
    expect(counter.calls).toBe(2);
  });
});
