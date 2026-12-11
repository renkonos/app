import { describe, expect, test } from "bun:test";
import { isOk, okAsync } from "@onrails/result";
import type { CorpusModel } from "@renkonos/core";
import { createCorpusModelsCache } from "./embedding";

const corpus: CorpusModel[] = [{ model: "bge-m3", count: 3 }];

/** A load that counts its calls and returns `models`. */
const countingLoad = (models: CorpusModel[]) => {
  const calls = { n: 0 };
  const load = () => {
    calls.n += 1;
    return okAsync(models);
  };
  return { calls, load };
};

describe("createCorpusModelsCache", () => {
  test("serves a repeat read from cache within the TTL", async () => {
    const cache = createCorpusModelsCache(1000, () => 0);
    const { calls, load } = countingLoad(corpus);

    await cache.get("ws", load);
    const second = await cache.get("ws", load);

    expect(calls.n).toBe(1);
    expect(isOk(second) && second.value).toEqual(corpus);
  });

  test("re-reads once the TTL elapses", async () => {
    let clock = 0;
    const cache = createCorpusModelsCache(1000, () => clock);
    const { calls, load } = countingLoad(corpus);

    await cache.get("ws", load);
    clock = 1000;
    await cache.get("ws", load);

    expect(calls.n).toBe(2);
  });

  test("invalidate(workspaceId) drops only that workspace", async () => {
    const cache = createCorpusModelsCache(1000, () => 0);
    const { calls, load } = countingLoad(corpus);

    await cache.get("ws", load);
    await cache.get("other", load);
    cache.invalidate("ws");
    await cache.get("ws", load);
    await cache.get("other", load);

    expect(calls.n).toBe(3);
  });

  test("bare invalidate() drops every workspace", async () => {
    const cache = createCorpusModelsCache(1000, () => 0);
    const { calls, load } = countingLoad(corpus);

    await cache.get("ws", load);
    await cache.get("other", load);
    cache.invalidate();
    await cache.get("ws", load);
    await cache.get("other", load);

    expect(calls.n).toBe(4);
  });

  test("an empty corpus is never cached", async () => {
    const cache = createCorpusModelsCache(1000, () => 0);
    const { calls, load } = countingLoad([]);

    await cache.get("ws", load);
    await cache.get("ws", load);

    expect(calls.n).toBe(2);
  });

  test("a load that races an invalidate is not stored", async () => {
    const cache = createCorpusModelsCache(1000, () => 0);
    const { calls, load } = countingLoad(corpus);

    const inFlight = cache.get("ws", load);
    cache.invalidate("ws");
    await inFlight;
    await cache.get("ws", load);

    expect(calls.n).toBe(2);
  });
});
