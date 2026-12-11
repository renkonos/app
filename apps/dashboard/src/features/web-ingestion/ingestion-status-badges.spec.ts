import { describe, expect, test } from "bun:test";
import { batchRowDetailKind } from "./batch-results";
import { statusBadgeMeta } from "./recent-ingestion-jobs-card";

const KNOWN_STATUSES = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "canceled",
] as const;

describe("statusBadgeMeta", () => {
  test("returns a variant for every known job status", () => {
    for (const status of KNOWN_STATUSES) {
      expect(statusBadgeMeta(status).variant).toBeDefined();
    }
  });

  test("does not throw on an unknown status (server/client skew)", () => {
    // The crash this guards: the recent-jobs poll re-renders the badge with
    // a status the compiled client doesn't know, tripping a non-exhaustive
    // match during render.
    expect(() => statusBadgeMeta("archived")).not.toThrow();
    expect(statusBadgeMeta("archived").variant).toBe("outline");
  });
});

describe("batchRowDetailKind", () => {
  test("groups known statuses into detail shapes", () => {
    expect(batchRowDetailKind("failed")).toBe("terminal-error");
    expect(batchRowDetailKind("error")).toBe("terminal-error");
    expect(batchRowDetailKind("canceled")).toBe("terminal-error");
    expect(batchRowDetailKind("succeeded")).toBe("succeeded");
    expect(batchRowDetailKind("queued")).toBe("active");
    expect(batchRowDetailKind("running")).toBe("active");
  });

  test("treats an unknown status as active instead of throwing", () => {
    expect(() => batchRowDetailKind("expanded")).not.toThrow();
    expect(batchRowDetailKind("expanded")).toBe("active");
  });
});
