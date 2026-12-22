import { describe, expect, test } from "bun:test";
import { createFormStore } from "@re-reduced/form/react";
import type { BatchIngestItemResult } from "~/server/services";
import { batchForm, toggleUrl } from "./batch-form-container";

const ROW: BatchIngestItemResult = {
  ok: true,
  url: "https://example.com/a",
  jobId: "job-1",
  status: "queued",
  deduped: false,
};

describe("batchForm", () => {
  test("a failed enqueue clears earlier results, and a success clears the error", () => {
    const store = createFormStore(batchForm);
    store.actions.enqueueSettled({ ok: true, results: [ROW] });
    store.actions.enqueueSettled({ ok: false, error: { message: "boom" } });
    expect(store.get("results")).toBeNull();
    expect(store.get("enqueueError")).toBe("boom");
    store.actions.enqueueSettled({ ok: true, results: [ROW] });
    expect(store.get("results")).toEqual([ROW]);
    expect(store.get("enqueueError")).toBeNull();
  });

  test("stores do not share values", () => {
    const first = createFormStore(batchForm);
    first.actions.setField({ name: "selected", value: new Set(["a"]) });
    expect(createFormStore(batchForm).get("values").selected.size).toBe(0);
  });
});

describe("toggleUrl", () => {
  test("adds and removes without mutating the input", () => {
    const before = new Set(["a"]);
    expect([...toggleUrl(before, "b")]).toEqual(["a", "b"]);
    expect([...toggleUrl(before, "a")]).toEqual([]);
    expect([...before]).toEqual(["a"]);
  });
});
