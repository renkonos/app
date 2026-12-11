import { describe, expect, test } from "bun:test";
import type { IngestionJobChildCounts } from "@renkonos/core";
import type { IngestionJobResult } from "~/server/services";
import {
  type BatchRow,
  statusFromJob,
  toAggregate,
} from "./batch-use-job-statuses";

const counts = (
  overrides: Partial<IngestionJobChildCounts> = {},
): IngestionJobChildCounts => ({
  total: 0,
  queued: 0,
  running: 0,
  succeeded: 0,
  failed: 0,
  canceled: 0,
  ...overrides,
});

const expanded = (children: IngestionJobChildCounts): IngestionJobResult => ({
  kind: "expanded",
  jobId: "job-1",
  childCount: children.total,
  children,
});

const row = (overrides: Partial<BatchRow> = {}): BatchRow => ({
  url: "archive.zip",
  jobId: "job-1",
  deduped: false,
  status: "queued",
  ...overrides,
});

describe("statusFromJob for expander jobs", () => {
  test("reports running while children are still queued", () => {
    const job = expanded(counts({ total: 215, queued: 214, succeeded: 1 }));
    expect(statusFromJob(job)).toBe("running");
  });

  test("reports running while children are executing", () => {
    const job = expanded(counts({ total: 3, running: 1, succeeded: 2 }));
    expect(statusFromJob(job)).toBe("running");
  });

  test("reports succeeded only once every child is terminal", () => {
    const job = expanded(counts({ total: 3, succeeded: 2, failed: 1 }));
    expect(statusFromJob(job)).toBe("succeeded");
  });

  test("reports failed when every child failed", () => {
    const job = expanded(counts({ total: 2, failed: 2 }));
    expect(statusFromJob(job)).toBe("failed");
  });

  test("a zero-child expander is terminal, not stuck running", () => {
    expect(statusFromJob(expanded(counts()))).toBe("succeeded");
  });

  test("non-expander jobs pass their own status through", () => {
    const job: IngestionJobResult = {
      kind: "running",
      jobId: "job-2",
      url: "https://example.com",
      extractGraph: false,
      createdAtMs: 0,
      startedAtMs: 0,
      progress: null,
    };
    expect(statusFromJob(job)).toBe("running");
    expect(statusFromJob(null)).toBe("queued");
  });
});

describe("toAggregate", () => {
  test("an expander contributes its fan-out, not a single row", () => {
    const rows = [
      row({
        status: "running",
        children: counts({
          total: 215,
          queued: 200,
          running: 5,
          succeeded: 10,
        }),
      }),
    ];
    // The bug this pins: pre-fix this read 1/1 done, 100%.
    expect(toAggregate(rows)).toEqual({
      total: 215,
      done: 10,
      succeeded: 10,
      failed: 0,
      running: 5,
    });
  });

  test("reaches 100% once every child is terminal", () => {
    const rows = [
      row({
        status: "succeeded",
        children: counts({ total: 215, succeeded: 213, failed: 2 }),
      }),
    ];
    const aggregate = toAggregate(rows);
    expect(aggregate.done).toBe(215);
    expect(aggregate.total).toBe(215);
    expect(aggregate.failed).toBe(2);
  });

  test("mixes expander and plain rows in one denominator", () => {
    const rows = [
      row({ status: "succeeded" }),
      row({ status: "failed" }),
      row({
        status: "running",
        children: counts({ total: 10, queued: 4, running: 1, succeeded: 5 }),
      }),
    ];
    expect(toAggregate(rows)).toEqual({
      total: 12,
      done: 7,
      succeeded: 6,
      failed: 1,
      running: 1,
    });
  });

  test("a zero-child expander still counts as one row", () => {
    const rows = [row({ status: "succeeded", children: counts() })];
    expect(toAggregate(rows)).toEqual({
      total: 1,
      done: 1,
      succeeded: 1,
      failed: 0,
      running: 0,
    });
  });

  test("plain rows aggregate as before", () => {
    const rows = [
      row({ status: "succeeded" }),
      row({ status: "running" }),
      row({ status: "queued" }),
      row({ status: "error" }),
      row({ status: "canceled" }),
    ];
    expect(toAggregate(rows)).toEqual({
      total: 5,
      done: 3,
      succeeded: 1,
      failed: 1,
      running: 1,
    });
  });

  test("no rows is an empty aggregate", () => {
    expect(toAggregate([])).toEqual({
      total: 0,
      done: 0,
      succeeded: 0,
      failed: 0,
      running: 0,
    });
  });
});
