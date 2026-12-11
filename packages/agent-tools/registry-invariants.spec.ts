import { describe, expect, it } from "bun:test";
import { sharedTools } from "./index";
import type { SharedTool } from "./types";

const tools = Object.values(sharedTools) as SharedTool[];

/**
 * Tools that write persistent state but are intentionally NOT gated behind
 * HITL approval. Adding to this set must be a conscious, reviewed decision —
 * a new writing tool that forgets `mutating` will fail the test below until
 * it is either gated or explicitly justified here.
 */
const INTENTIONAL_UNGATED_WRITES = new Set(["graph_feedback"]);

describe("sharedTools registry invariants", () => {
  it("every tool declares boolean writes and mutating flags", () => {
    for (const t of tools) {
      expect(typeof t.writes, `${t.name}.writes`).toBe("boolean");
      expect(typeof t.mutating, `${t.name}.mutating`).toBe("boolean");
    }
  });

  it("a mutating (gated) tool must also write — gating a read is meaningless", () => {
    const gatedReads = tools.filter((t) => t.mutating && !t.writes);
    expect(gatedReads.map((t) => t.name)).toEqual([]);
  });

  it("ungated writes match the documented allowlist (no silent drift)", () => {
    const ungatedWrites = tools
      .filter((t) => t.writes && !t.mutating)
      .map((t) => t.name)
      .sort();
    expect(ungatedWrites).toEqual([...INTENTIONAL_UNGATED_WRITES].sort());
  });
});
