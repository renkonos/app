import { describe, expect, test } from "bun:test";
import {
  ConcurrencyAbortedError,
  mapWithConcurrency,
  toBatches,
} from "./concurrency";

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

describe("mapWithConcurrency", () => {
  test("preserves input order regardless of completion order", async () => {
    const out = await mapWithConcurrency([1, 2, 3, 4], 2, async (n) => {
      // Smaller numbers wait longer, so completion order is reversed.
      await new Promise((r) => setTimeout(r, (5 - n) * 2));
      return n * 10;
    });
    expect(out).toEqual([10, 20, 30, 40]);
  });

  test("never exceeds the concurrency limit", async () => {
    let inFlight = 0;
    let peak = 0;
    await mapWithConcurrency(
      Array.from({ length: 20 }, (_, i) => i),
      3,
      async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await tick();
        inFlight -= 1;
      },
    );
    expect(peak).toBeLessThanOrEqual(3);
  });

  test("passes the index to the mapper", async () => {
    const out = await mapWithConcurrency(
      ["a", "b", "c"],
      2,
      async (v, i) => `${v}${i}`,
    );
    expect(out).toEqual(["a0", "b1", "c2"]);
  });

  test("returns empty for empty input", async () => {
    expect(await mapWithConcurrency([], 4, async () => 1)).toEqual([]);
  });

  test("clamps a limit larger than the input length", async () => {
    let peak = 0;
    let inFlight = 0;
    await mapWithConcurrency([1, 2], 99, async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await tick();
      inFlight -= 1;
    });
    expect(peak).toBeLessThanOrEqual(2);
  });

  test("drains in-flight then rejects when signal aborts", async () => {
    const controller = new AbortController();
    let started = 0;
    const run = mapWithConcurrency(
      [1, 2, 3, 4, 5, 6],
      2,
      async () => {
        started += 1;
        if (started === 2) controller.abort();
        await new Promise((r) => setTimeout(r, 20));
        return 1;
      },
      { signal: controller.signal },
    );
    await expect(run).rejects.toBeInstanceOf(ConcurrencyAbortedError);
    expect(started).toBeLessThanOrEqual(4);
  });
});

describe("toBatches", () => {
  test("slices into fixed-size batches with a short tail", () => {
    expect(toBatches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(toBatches([], 3)).toEqual([]);
  });
});
