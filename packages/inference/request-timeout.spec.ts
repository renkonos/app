import { describe, expect, it } from "bun:test";
import { createTimeoutFetch, type FetchFn } from "./request-timeout";

describe("createTimeoutFetch", () => {
  it("aborts a request that outlives the timeout", async () => {
    // A base fetch that only settles when its signal aborts — i.e. a hung
    // server. Without the timeout this promise would never resolve.
    const hangingFetch: FetchFn = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal?.reason ?? new Error("aborted")),
        );
      });

    const timed = createTimeoutFetch(10, hangingFetch);
    await expect(timed("https://example.test")).rejects.toThrow(
      /timed out after 10ms/,
    );
  });

  it("passes through a fast response and clears the timer", async () => {
    const fastFetch: FetchFn = async () => new Response("ok", { status: 200 });
    const timed = createTimeoutFetch(1000, fastFetch);
    const res = await timed("https://example.test");
    expect(res.status).toBe(200);
  });

  it("aborts early when the caller's signal aborts before the timeout", async () => {
    const hangingFetch: FetchFn = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal?.reason ?? new Error("aborted")),
        );
      });
    const controller = new AbortController();
    const timed = createTimeoutFetch(10_000, hangingFetch);
    const promise = timed("https://example.test", {
      signal: controller.signal,
    });
    controller.abort(new Error("caller cancelled"));
    await expect(promise).rejects.toThrow(/caller cancelled/);
  });
});
