import { describe, expect, test } from "bun:test";
import {
  admitState,
  CircuitOpenError,
  type CircuitState,
  circuitKey,
  createCircuitRegistry,
  failureState,
  isCircuitOpenError,
  successState,
} from "./circuit-breaker";

/** Mutable fake clock; tests advance `ms` between breaker calls. */
type TestClock = { ms: number };

describe("admitState", () => {
  test("permits while closed", () => {
    const state: CircuitState = { kind: "closed", failures: 3 };
    const transition = admitState({ state, nowMs: 0, resetTimeoutMs: 100 });
    expect(transition.decision).toEqual({ kind: "permit" });
    expect(transition.state).toEqual(state);
  });

  test("rejects while open with the remaining cool-down", () => {
    const state: CircuitState = { kind: "open", openedAtMs: 1_000 };
    const transition = admitState({
      state,
      nowMs: 1_400,
      resetTimeoutMs: 1_000,
    });
    expect(transition.decision).toEqual({ kind: "reject", retryAfterMs: 600 });
    expect(transition.state.kind).toBe("open");
  });

  test("moves to half-open and permits a trial once the cool-down elapses", () => {
    const transition = admitState({
      state: { kind: "open", openedAtMs: 1_000 },
      nowMs: 2_000,
      resetTimeoutMs: 1_000,
    });
    expect(transition.decision).toEqual({ kind: "permit" });
    expect(transition.state.kind).toBe("half-open");
  });

  test("rejects a concurrent caller while the trial is in flight", () => {
    const transition = admitState({
      state: { kind: "half-open", openedAtMs: 1_000 },
      nowMs: 5_000,
      resetTimeoutMs: 1_000,
    });
    expect(transition.decision).toEqual({
      kind: "reject",
      retryAfterMs: 1_000,
    });
  });
});

describe("failureState", () => {
  test("accumulates failures below the threshold", () => {
    expect(
      failureState({
        state: { kind: "closed", failures: 1 },
        nowMs: 5,
        failureThreshold: 3,
      }),
    ).toEqual({ kind: "closed", failures: 2 });
  });

  test("opens on the threshold failure", () => {
    expect(
      failureState({
        state: { kind: "closed", failures: 2 },
        nowMs: 5,
        failureThreshold: 3,
      }),
    ).toEqual({ kind: "open", openedAtMs: 5 });
  });

  test("a failed half-open trial re-opens and restarts the cool-down", () => {
    expect(
      failureState({
        state: { kind: "half-open", openedAtMs: 1 },
        nowMs: 99,
        failureThreshold: 3,
      }),
    ).toEqual({ kind: "open", openedAtMs: 99 });
  });
});

describe("successState", () => {
  test("clears the failure run", () => {
    expect(successState()).toEqual({ kind: "closed", failures: 0 });
  });
});

describe("createCircuitRegistry", () => {
  const registryAt = (clock: TestClock) =>
    createCircuitRegistry({
      failureThreshold: 2,
      resetTimeoutMs: 1_000,
      now: () => clock.ms,
    });

  test("opens after consecutive failures, then fails fast", () => {
    const clock = { ms: 0 };
    const registry = registryAt(clock);

    expect(registry.admit("http://a")).toEqual({ kind: "permit" });
    registry.recordFailure("http://a");
    registry.recordFailure("http://a");

    expect(registry.stateOf("http://a").kind).toBe("open");
    expect(registry.admit("http://a")).toEqual({
      kind: "reject",
      retryAfterMs: 1_000,
    });
  });

  test("a success mid-run resets the failure count", () => {
    const clock = { ms: 0 };
    const registry = registryAt(clock);

    registry.recordFailure("http://a");
    registry.recordSuccess("http://a");
    registry.recordFailure("http://a");

    expect(registry.stateOf("http://a")).toEqual({
      kind: "closed",
      failures: 1,
    });
    expect(registry.admit("http://a")).toEqual({ kind: "permit" });
  });

  test("half-open trial success closes the circuit", () => {
    const clock = { ms: 0 };
    const registry = registryAt(clock);

    registry.recordFailure("http://a");
    registry.recordFailure("http://a");
    clock.ms = 1_000;

    expect(registry.admit("http://a")).toEqual({ kind: "permit" });
    registry.recordSuccess("http://a");
    expect(registry.stateOf("http://a")).toEqual({
      kind: "closed",
      failures: 0,
    });
  });

  test("half-open trial failure re-opens for another cool-down", () => {
    const clock = { ms: 0 };
    const registry = registryAt(clock);

    registry.recordFailure("http://a");
    registry.recordFailure("http://a");
    clock.ms = 1_000;
    registry.admit("http://a");
    registry.recordFailure("http://a");

    expect(registry.stateOf("http://a")).toEqual({
      kind: "open",
      openedAtMs: 1_000,
    });
    clock.ms = 1_500;
    expect(registry.admit("http://a")).toEqual({
      kind: "reject",
      retryAfterMs: 500,
    });
  });

  test("keys are isolated — one host's outage doesn't trip another", () => {
    const clock = { ms: 0 };
    const registry = registryAt(clock);

    registry.recordFailure("http://a");
    registry.recordFailure("http://a");

    expect(registry.admit("http://b")).toEqual({ kind: "permit" });
    expect(registry.stateOf("http://b")).toEqual({
      kind: "closed",
      failures: 0,
    });
  });
});

describe("circuitKey", () => {
  test("scopes by host origin, not path", () => {
    expect(circuitKey("http://host:1234/v1/embeddings")).toBe(
      "http://host:1234",
    );
    expect(circuitKey("http://host:1234/v1/chat")).toBe("http://host:1234");
  });

  test("falls back to the raw target when unparseable", () => {
    expect(circuitKey("/relative/path")).toBe("/relative/path");
  });
});

describe("CircuitOpenError", () => {
  test("is identifiable and carries the wait hint", () => {
    const error = new CircuitOpenError({
      key: "http://a",
      url: "http://a/v1",
      retryAfterMs: 250,
    });
    expect(isCircuitOpenError(error)).toBe(true);
    expect(isCircuitOpenError(new Error("nope"))).toBe(false);
    expect(error.retryAfterMs).toBe(250);
    expect(error.name).toBe("CircuitOpenError");
  });
});
