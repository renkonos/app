import { describe, expect, test } from "bun:test";
import {
  isPreservedWorkspace,
  PRESERVED_WORKSPACE_PREFIXES,
} from "./test-helpers";

describe("isPreservedWorkspace", () => {
  test("preserves the HotPotQA pool and its embed-model variants", () => {
    for (const name of [
      "hotpot-pool",
      "hotpot-pool-eg300m",
      "hotpot-pool-sidecar",
    ]) {
      expect(isPreservedWorkspace(name)).toBe(true);
    }
  });

  test("preserves LongMemEval corpora", () => {
    expect(isPreservedWorkspace("longmemeval-oracle")).toBe(true);
  });

  test("does not preserve ordinary test workspaces", () => {
    for (const name of [
      "test-1730000000000",
      "chat_test_1",
      "merge-test-profile",
      "Default",
      "",
    ]) {
      expect(isPreservedWorkspace(name)).toBe(false);
    }
  });

  test("matches on prefix, not substring — a test workspace merely mentioning the pool is still cleaned", () => {
    expect(isPreservedWorkspace("test-hotpot-pool-copy")).toBe(false);
  });

  test("every prefix is non-empty, or everything would be preserved", () => {
    for (const p of PRESERVED_WORKSPACE_PREFIXES) {
      expect(p.length).toBeGreaterThan(0);
    }
  });
});
