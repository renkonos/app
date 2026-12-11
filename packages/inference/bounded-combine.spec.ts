import { describe, expect, it } from "bun:test";
import {
  errAsync,
  isErr,
  isOk,
  okAsync,
  ResultAsync,
  unwrapOk,
} from "@onrails/result";
import { boundedCombine } from "./bounded-combine";

describe("boundedCombine", () => {
  it("preserves order and returns all results", async () => {
    const result = await boundedCombine([1, 2, 3, 4, 5], 2, (n) =>
      okAsync(n * 10),
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual([10, 20, 30, 40, 50]);
    // unwrapOk is exercised to keep the import meaningful
    expect(unwrapOk(result)).toEqual([10, 20, 30, 40, 50]);
  });

  it("never runs more than `limit` operations at once", async () => {
    let inFlight = 0;
    let peak = 0;
    // Eager work that starts the moment fn is called, modelling tryAsync-backed
    // provider calls — this is what boundedCombine must keep bounded.
    const fn = (n: number) =>
      ResultAsync.fromSafePromise<number, Error>(
        (async () => {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          await Promise.resolve();
          await Promise.resolve();
          inFlight -= 1;
          return n;
        })(),
      );

    await boundedCombine([1, 2, 3, 4, 5, 6, 7], 3, fn);
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(1);
  });

  it("short-circuits on the first error", async () => {
    const result = await boundedCombine([1, 2, 3], 2, (n) =>
      n === 2 ? errAsync(new Error("boom")) : okAsync(n),
    );
    expect(isErr(result)).toBe(true);
  });
});
