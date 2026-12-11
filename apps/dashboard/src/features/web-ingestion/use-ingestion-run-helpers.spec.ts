import { describe, expect, test } from "bun:test";
import type { IngestionJobResult } from "~/server/services";
import { type ToRunStateInput, toRunState } from "./use-ingestion-run-helpers";

const input = (over: Partial<ToRunStateInput>): ToRunStateInput => ({
  enqueueError: null,
  enqueuePending: false,
  enqueueSubmittedAt: 0,
  pendingExtractGraph: false,
  jobResult: null,
  jobError: null,
  enqueueDeduped: false,
  canceling: false,
  ...over,
});

describe("toRunState", () => {
  test("maps a succeeded job to a success run", () => {
    const jobResult = {
      kind: "succeeded",
      jobId: "j1",
      result: { ok: true, artifactId: "a1" },
    } as unknown as IngestionJobResult;
    expect(toRunState(input({ jobResult })).kind).toBe("success");
  });

  test("maps queued/running to a running run", () => {
    const jobResult = {
      kind: "running",
      jobId: "j1",
      url: "https://x",
      extractGraph: false,
      createdAtMs: 1,
      startedAtMs: 1,
      progress: null,
    } as unknown as IngestionJobResult;
    expect(toRunState(input({ jobResult })).kind).toBe("running");
  });

  test("does not throw on an unknown job kind (server/client skew)", () => {
    // The reported crash: a polled job result carries a kind the compiled
    // client build doesn't handle, and the render-time match blows up.
    const jobResult = {
      kind: "teleported",
      jobId: "j1",
    } as unknown as IngestionJobResult;
    expect(() => toRunState(input({ jobResult }))).not.toThrow();
    expect(toRunState(input({ jobResult })).kind).toBe("idle");
  });
});
