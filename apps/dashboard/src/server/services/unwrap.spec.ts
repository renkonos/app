import { describe, expect, it } from "bun:test";
import { err, ok, ResultAsync } from "@onrails/result";
import { unwrapOrThrow } from "./unwrap";

type EnqueueWire = { jobId: string };

describe("unwrapOrThrow", () => {
  it("unwraps sync Ok results", () => {
    expect(unwrapOrThrow(ok(42))).toBe(42);
  });

  it("throws sync Err results", () => {
    expect(() => unwrapOrThrow(err("nope"))).toThrow("nope");
  });

  it("unwraps ResultAsync values", async () => {
    await expect(unwrapOrThrow(ResultAsync.ok("queued"))).resolves.toBe(
      "queued",
    );
  });

  it("unwraps ResultAsync-like values from another module copy", async () => {
    const foreignAsync = {
      match: <U1>(
        onOk: (value: EnqueueWire) => U1,
        _onErr: (error: unknown) => U1,
      ) => Promise.resolve(onOk({ jobId: "job-1" })),
      resolve: async () => ok({ jobId: "job-1" }),
    };

    await expect(
      unwrapOrThrow(
        foreignAsync as unknown as ResultAsync<EnqueueWire, unknown>,
      ),
    ).resolves.toEqual({ jobId: "job-1" });
  });
});
