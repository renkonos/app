/**
 * Circuit breaker for outbound provider/sidecar calls.
 *
 * A sustained provider outage otherwise makes every request in a batch wait
 * out the full timeout + retry budget before failing. After
 * `failureThreshold` consecutive final failures to a host the circuit opens
 * and calls fail fast for `resetTimeoutMs`, then a single half-open trial
 * decides whether to close or re-open.
 *
 * State is per-registry, per-key (host origin) — never module-global, so a
 * client's breaker can't be tripped by an unrelated caller and tests don't
 * leak state into each other. Callers that build a client per request should
 * pass a shared registry explicitly to get useful state.
 */

import { match } from "@onrails/pattern";

export const DEFAULT_FAILURE_THRESHOLD = 5;
export const DEFAULT_RESET_TIMEOUT_MS = 10_000;

/** Closed = passing traffic; open = failing fast; half-open = trial in flight. */
export type CircuitState =
  | { kind: "closed"; failures: number }
  | { kind: "open"; openedAtMs: number }
  | { kind: "half-open"; openedAtMs: number };

export type CircuitDecision =
  | { kind: "permit" }
  | { kind: "reject"; retryAfterMs: number };

export type CircuitBreakerConfig = {
  /** Consecutive final failures to a key before the circuit opens. */
  failureThreshold?: number;
  /** Cool-down (ms) before a half-open trial request is admitted. */
  resetTimeoutMs?: number;
  /** Injectable clock (ms) so breaker behavior is deterministic in tests. */
  now?: () => number;
};

export type CircuitRegistry = {
  admit: (key: string) => CircuitDecision;
  recordSuccess: (key: string) => void;
  recordFailure: (key: string) => void;
  /** Current state for a key; `closed` with no failures when never seen. */
  stateOf: (key: string) => CircuitState;
};

type CircuitOpenErrorParams = {
  key: string;
  url: string;
  retryAfterMs: number;
};

/**
 * Fast-fail error raised in place of a request the breaker refused. Distinct
 * from the underlying network/HTTP error so callers and logs can tell "we
 * never tried" from "we tried and it failed".
 */
export class CircuitOpenError extends Error {
  readonly key: string;
  readonly url: string;
  readonly retryAfterMs: number;

  constructor(params: CircuitOpenErrorParams) {
    super(
      `Circuit open for ${params.key}; retry in ${params.retryAfterMs}ms (${params.url})`,
    );
    this.name = "CircuitOpenError";
    this.key = params.key;
    this.url = params.url;
    this.retryAfterMs = params.retryAfterMs;
  }
}

export const isCircuitOpenError = (error: unknown): error is CircuitOpenError =>
  error instanceof CircuitOpenError;

const CLOSED_FRESH: CircuitState = { kind: "closed", failures: 0 };

type AdmitTransition = { state: CircuitState; decision: CircuitDecision };

type AdmitParams = {
  state: CircuitState;
  nowMs: number;
  resetTimeoutMs: number;
};

type OpenState = Extract<CircuitState, { kind: "open" }>;
type ClosedState = Extract<CircuitState, { kind: "closed" }>;

const PERMIT: CircuitDecision = { kind: "permit" };
const rejectFor = (retryAfterMs: number): CircuitDecision => ({
  kind: "reject",
  retryAfterMs,
});
const openedAt = (nowMs: number): CircuitState => ({
  kind: "open",
  openedAtMs: nowMs,
});

type AdmitOpenParams = {
  state: OpenState;
  nowMs: number;
  resetTimeoutMs: number;
};

/**
 * An open circuit admits nothing until its cool-down elapses, then moves to
 * half-open and admits exactly one trial.
 */
const admitOpen = (params: AdmitOpenParams): AdmitTransition => {
  const { state, nowMs, resetTimeoutMs } = params;
  const elapsed = nowMs - state.openedAtMs;

  return elapsed < resetTimeoutMs
    ? { state, decision: rejectFor(resetTimeoutMs - elapsed) }
    : {
        state: { kind: "half-open", openedAtMs: state.openedAtMs },
        decision: PERMIT,
      };
};

/**
 * Admission decision as a pure transition, so the state machine is testable
 * without a client or a fetch. A concurrent caller arriving while a half-open
 * trial is in flight is rejected rather than piling onto a host that may still
 * be down.
 */
export function admitState(params: AdmitParams): AdmitTransition {
  const { state, nowMs, resetTimeoutMs } = params;

  return match(state)
    .returnType<AdmitTransition>()
    .with({ kind: "closed" }, (closed) => ({
      state: closed,
      decision: PERMIT,
    }))
    .with({ kind: "half-open" }, (trial) => ({
      state: trial,
      decision: rejectFor(resetTimeoutMs),
    }))
    .with({ kind: "open" }, (open) =>
      admitOpen({ state: open, nowMs, resetTimeoutMs }),
    )
    .exhaustive();
}

/** Any success closes the circuit and clears the failure run. */
export const successState = (): CircuitState => CLOSED_FRESH;

type FailureParams = {
  state: CircuitState;
  nowMs: number;
  failureThreshold: number;
};

type CountFailureParams = {
  state: ClosedState;
  nowMs: number;
  failureThreshold: number;
};

const countFailure = (params: CountFailureParams): CircuitState => {
  const failures = params.state.failures + 1;
  return failures >= params.failureThreshold
    ? openedAt(params.nowMs)
    : { kind: "closed", failures };
};

/**
 * A failed half-open trial re-opens immediately, restarting the cool-down; a
 * failure arriving against an already-open circuit does the same. Otherwise
 * failures accumulate until the threshold trips it.
 */
export function failureState(params: FailureParams): CircuitState {
  const { state, nowMs, failureThreshold } = params;

  return match(state)
    .returnType<CircuitState>()
    .with({ kind: "closed" }, (closed) =>
      countFailure({ state: closed, nowMs, failureThreshold }),
    )
    .with({ kind: "half-open" }, () => openedAt(nowMs))
    .with({ kind: "open" }, () => openedAt(nowMs))
    .exhaustive();
}

export function createCircuitRegistry(
  config: CircuitBreakerConfig = {},
): CircuitRegistry {
  const failureThreshold = config.failureThreshold ?? DEFAULT_FAILURE_THRESHOLD;
  const resetTimeoutMs = config.resetTimeoutMs ?? DEFAULT_RESET_TIMEOUT_MS;
  const now = config.now ?? Date.now;
  const states = new Map<string, CircuitState>();

  const stateOf = (key: string): CircuitState =>
    states.get(key) ?? CLOSED_FRESH;

  return {
    stateOf,
    admit: (key) => {
      const { state, decision } = admitState({
        state: stateOf(key),
        nowMs: now(),
        resetTimeoutMs,
      });
      states.set(key, state);
      return decision;
    },
    recordSuccess: (key) => {
      states.set(key, successState());
    },
    recordFailure: (key) => {
      states.set(
        key,
        failureState({ state: stateOf(key), nowMs: now(), failureThreshold }),
      );
    },
  };
}

let shared: CircuitRegistry | undefined;

/**
 * Process-wide registry, keyed by host origin. Provider and sidecar clients
 * are rebuilt per service instantiation (see `createInferenceProvider`,
 * `ResolutionService`), so a per-client registry would forget every failure
 * between requests and never trip. An outage is a fact about the host, not
 * about one client object — sharing here is the point, and it stays explicit:
 * nothing consults this unless a call site asks for it, and tests pass their
 * own registry.
 */
export function sharedCircuitRegistry(): CircuitRegistry {
  shared ??= createCircuitRegistry();
  return shared;
}

/**
 * Breaker scope key: the host origin, so every path on one provider shares a
 * circuit (an outage is a host property, not a route one). Falls back to the
 * raw target for inputs `URL` can't parse.
 */
export function circuitKey(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}
