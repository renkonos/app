import { describe, expect, test } from "bun:test";
import {
  assertMutationAllowed,
  MutationBlockedError,
  markUntrustedContentSeen,
} from "./mutation-gate";

describe("assertMutationAllowed", () => {
  test("blocks mutating tools after retrieval in the same turn", () => {
    const gate = { retrievalSeen: true };
    expect(() =>
      assertMutationAllowed({
        toolName: "artifact_ingest",
        mutating: true,
        blockAfterRetrieval: true,
        gate,
      }),
    ).toThrow(MutationBlockedError);
  });

  test("allows mutating tools when the gate is disabled", () => {
    const gate = { retrievalSeen: true };
    expect(() =>
      assertMutationAllowed({
        toolName: "artifact_ingest",
        mutating: true,
        blockAfterRetrieval: false,
        gate,
      }),
    ).not.toThrow();
  });

  test("allows mutating tools before any retrieval", () => {
    const gate = { retrievalSeen: false };
    expect(() =>
      assertMutationAllowed({
        toolName: "artifact_ingest",
        mutating: true,
        blockAfterRetrieval: true,
        gate,
      }),
    ).not.toThrow();
  });

  test("never blocks a non-mutating tool", () => {
    const gate = { retrievalSeen: true };
    expect(() =>
      assertMutationAllowed({
        toolName: "memory_search",
        mutating: false,
        blockAfterRetrieval: true,
        gate,
      }),
    ).not.toThrow();
  });

  test("checking alone does not arm the gate — arming is a separate, post-execution step", () => {
    const gate = { retrievalSeen: false };
    assertMutationAllowed({
      toolName: "memory_search",
      mutating: false,
      blockAfterRetrieval: true,
      gate,
    });
    expect(gate.retrievalSeen).toBe(false);
  });
});

describe("markUntrustedContentSeen", () => {
  test("arms the gate, closing it to subsequent mutating tools", () => {
    const gate = { retrievalSeen: false };
    markUntrustedContentSeen(gate);
    expect(gate.retrievalSeen).toBe(true);
    expect(() =>
      assertMutationAllowed({
        toolName: "memory_remember",
        mutating: true,
        blockAfterRetrieval: true,
        gate,
      }),
    ).toThrow(MutationBlockedError);
  });

  test("tolerates an absent gate (adapters that opt out)", () => {
    expect(() => markUntrustedContentSeen(undefined)).not.toThrow();
  });
});
