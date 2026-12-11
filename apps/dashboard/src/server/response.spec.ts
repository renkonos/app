import { describe, expect, it } from "bun:test";
import { fetchEnqueueIngestWebResult, unwrapServerFnWire } from "./response";

describe("unwrapServerFnWire", () => {
  it("returns undefined for nullish wire", () => {
    expect(unwrapServerFnWire(null)).toBeUndefined();
    expect(unwrapServerFnWire(undefined)).toBeUndefined();
  });

  it("peels middleware { result } wrappers", () => {
    expect(unwrapServerFnWire<number[]>({ result: [1, 2] })).toEqual([1, 2]);
  });

  it("returns undefined for leaked middleware { error } wrappers", () => {
    expect(unwrapServerFnWire({ error: new Error("boom") })).toBeUndefined();
    expect(
      unwrapServerFnWire({ result: undefined, error: "boom" }),
    ).toBeUndefined();
  });

  it("passes through domain failure payloads that carry an error field", () => {
    const failure = { ok: false, error: { code: "x", message: "y" } };
    expect(unwrapServerFnWire<typeof failure>(failure)).toEqual(failure);
  });

  it("keeps a succeeded ingestion job whose payload field is named result", () => {
    const job = {
      kind: "succeeded" as const,
      jobId: "j1",
      result: { ok: true as const, artifactId: "a1" },
    };
    expect(unwrapServerFnWire<typeof job>(job)).toEqual(job);
  });

  it("passes through plain payloads", () => {
    expect(
      unwrapServerFnWire<{ ok: true; jobId: string }>({
        ok: true,
        jobId: "j1",
      }),
    ).toEqual({
      ok: true,
      jobId: "j1",
    });
  });
});

describe("fetchEnqueueIngestWebResult", () => {
  it("returns discriminated ok payloads", async () => {
    const result = await fetchEnqueueIngestWebResult(async () => ({
      ok: true,
      jobId: "job-1",
      status: "queued",
      deduped: false,
    }));
    expect(result).toEqual({
      ok: true,
      jobId: "job-1",
      status: "queued",
      deduped: false,
    });
  });

  it("unwraps middleware-wrapped enqueue payloads", async () => {
    const result = await fetchEnqueueIngestWebResult(async () => ({
      result: {
        ok: true,
        jobId: "job-mw",
        status: "queued",
        deduped: false,
      },
    }));
    expect(result).toEqual({
      ok: true,
      jobId: "job-mw",
      status: "queued",
      deduped: false,
    });
  });

  it("returns enqueue_empty_response when wire is empty", async () => {
    const result = await fetchEnqueueIngestWebResult(async () => undefined);
    expect(result).toEqual({
      ok: false,
      error: {
        code: "enqueue_empty_response",
        message:
          "Enqueue returned no payload from the server. Reload the page and try again.",
      },
    });
  });
});
