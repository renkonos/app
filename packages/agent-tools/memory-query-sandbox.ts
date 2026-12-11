import type { ResultAsync } from "@onrails/result";
import { tryAsync } from "@onrails/result";
import { logger } from "@renkonos/core";
import {
  newQuickJSAsyncWASMModule,
  type QuickJSAsyncContext,
  type QuickJSAsyncRuntime,
  type QuickJSHandle,
  shouldInterruptAfterDeadline,
} from "quickjs-emscripten";
import { z } from "zod";
import {
  artifactAggregateInput,
  executeArtifactAggregate,
} from "./artifact-aggregate";
import { artifactGetInput, executeArtifactGet } from "./artifact-get";
import {
  type ArtifactListInput,
  type ArtifactListOutput,
  artifactListInput,
  executeArtifactList,
} from "./artifact-list";
import {
  type ArtifactSearchInput,
  type ArtifactSearchOutput,
  artifactSearchInput,
  executeArtifactSearch,
} from "./artifact-search";
import {
  type ArtifactWindowInput,
  type ArtifactWindowOutput,
  artifactWindowInput,
  executeArtifactWindow,
} from "./artifact-window";
import {
  executeGraphGetEvidence,
  graphGetEvidenceInput,
} from "./graph-get-evidence";
import {
  executeGraphGetNeighborhood,
  graphGetNeighborhoodInput,
} from "./graph-get-neighborhood";
import {
  executeGraphGetSubgraph,
  graphGetSubgraphInput,
} from "./graph-get-subgraph";
import {
  executeGraphSearch,
  type GraphSearchInput,
  type GraphSearchOutput,
  graphSearchInput,
} from "./graph-search";
import type { AgentToolServices, ToolCtx } from "./types";

const MAX_RESULT_BYTES = 256 * 1024;
const MEMORY_LIMIT_BYTES = 32 * 1024 * 1024;
const MAX_STACK_SIZE_BYTES = 1024 * 1024;
/**
 * Extra grace beyond the caller's timeoutMs before we give up waiting on the
 * sandbox. QuickJS's interrupt handler is checked between bytecode steps, not
 * continuously, so an allocation-heavy loop can overrun the requested
 * deadline (observed ~2.7x in a de-risking spike) before it actually aborts.
 * This wall-clock backstop only stops us from *waiting* on a stuck call — it
 * cannot forcibly kill the underlying WASM computation.
 */
const TIMEOUT_GRACE_MS = 2_000;
/**
 * How long past the caller's own backstop (`timeoutMs + TIMEOUT_GRACE_MS`) we
 * keep the queue slot held, waiting for the abandoned QuickJS computation to
 * actually abort. Past that we assume the runtime is wedged, poison it and let
 * the next call build a fresh one — a leaked runtime beats a permanently
 * wedged queue.
 *
 * Relative, not absolute: a program legitimately running near the 60s ceiling
 * (the widest jobs are steered here on purpose, see memory-query.ts) must not
 * be mistaken for a wedge, and a wedged 10s default must not hold the slot for
 * a flat 30s either.
 */
const ABANDON_GRACE_MS = 30_000;
/** Guest console.log budget. Caps host heap growth from a logging loop. */
const MAX_LOG_LINES = 100;
const MAX_LOG_LINE_CHARS = 1_000;
/**
 * Per-run SDK call budget. Every `artifacts.*`/`graph.*`/`evidence.*` call is
 * a Postgres round trip, and nothing else in the sandbox limits I/O — a
 * mis-generated pagination loop can otherwise issue thousands inside the
 * wall-clock budget.
 */
const MAX_SDK_CALLS = 300;
/** Emit a runtime-health line every N runs since the last runtime init. */
const RUN_LOG_INTERVAL = 100;

export interface SandboxRunArgs {
  code: string;
  timeoutMs: number;
  services: AgentToolServices;
  ctx: ToolCtx;
  /**
   * Which QuickJS runtime + queue this program runs on. Programs on the same
   * lane are serialized (see {@link enqueue}), so a tool whose calls block on
   * something slow — a browser navigating, a search API answering — must not
   * share the retrieval lane, where a 10s default assumes local Postgres round
   * trips. Defaults to `memory_query`, i.e. the retrieval lane.
   */
  lane?: string;
  /**
   * Guest SDK to expose. Defaults to the read-only retrieval SDK
   * ({@link memorySandboxExtension}) so existing callers are unaffected;
   * `browser_run` passes its own instead of adding to it, keeping web content
   * and the memory store in separate programs.
   */
  extensions?: readonly SandboxExtension[];
}

/**
 * A guest SDK: the JS surface a program sees, plus the host functions behind
 * it. Splitting this out is what lets one hardened QuickJS runner serve both
 * `memory_query` and `browser_run` without either learning about the other.
 */
export interface SandboxExtension {
  /** Guest-side source appended to the shared prelude. */
  prelude: string;
  hostCalls: (context: SandboxExtensionContext) => Record<string, HostCall>;
}

export interface SandboxExtensionContext {
  services: AgentToolServices;
  ctx: ToolCtx;
  /** Push a host-side note into the program's `logs` (see `listDiagnostics`). */
  note: (line: string) => void;
  /** Wraps a host call in the shared per-run I/O budget. */
  budgeted: (call: HostCall) => HostCall;
}

export interface SandboxRunResult {
  result: unknown;
  logs: string[];
  truncated: boolean;
  durationMs: number;
}

// --- process-lifetime singletons ------------------------------------------
//
// A de-risking spike found that calling `runtime.dispose()` after any host
// function has been registered on one of its contexts crashes under Bun
// (either a catchable "HostRef not found" error, or a harder emscripten
// assertion abort). The workaround, verified safe across repeated calls
// including after an interrupt and an OOM: never dispose the runtime.
// Instead keep one runtime alive for the process lifetime and only ever
// dispose the per-call context.

let modulePromise: ReturnType<typeof newQuickJSAsyncWASMModule> | undefined;
const getModule = () => {
  // Don't let a failed init (e.g. a missing WASM asset) wedge every future
  // memory_query call for the rest of the process's life: `??=` only skips
  // reassignment for a nullish `modulePromise`, so a *resolved* promise stays
  // cached (as intended, to reuse the module) but a *rejected* one is cleared
  // here so the next call retries instead of replaying the same failure.
  if (modulePromise === undefined) {
    modulePromise = newQuickJSAsyncWASMModule();
    modulePromise.catch(() => {
      modulePromise = undefined;
    });
  }
  return modulePromise;
};

/**
 * One runtime + queue per lane. A single QuickJS runtime executes one script
 * at a time, so everything on a lane is serialized; keeping `browser_run` on
 * its own lane means a 2-minute browser program can't sit in front of a 10s
 * retrieval query.
 */
interface Lane {
  runtime?: Promise<QuickJSAsyncRuntime>;
  runsSinceInit: number;
  queue: Promise<unknown>;
}

const lanes = new Map<string, Lane>();

const getLane = (name: string): Lane => {
  const existing = lanes.get(name);
  if (existing) return existing;
  const lane: Lane = { runsSinceInit: 0, queue: Promise.resolve() };
  lanes.set(name, lane);
  return lane;
};

const getRuntime = async (lane: Lane): Promise<QuickJSAsyncRuntime> => {
  // Same reset-on-reject treatment as getModule: this chains off it, so a
  // module init failure would otherwise wedge the cached runtime too.
  if (lane.runtime === undefined) {
    lane.runsSinceInit = 0;
    lane.runtime = getModule().then((mod) => mod.newRuntime());
    lane.runtime.catch(() => {
      lane.runtime = undefined;
    });
  }
  return lane.runtime;
};

/** Drop the cached runtime without disposing it (disposal crashes Bun). */
const poisonRuntime = (lane: Lane): void => {
  lane.runtime = undefined;
};

/**
 * `setInterruptHandler`/`setMemoryLimit` are runtime-level, and a QuickJS
 * runtime can only execute one script at a time, so concurrent memory_query
 * calls must queue rather than interleave against the shared runtime.
 *
 * The slot is therefore released on `settled` — when the QuickJS computation
 * itself finishes — not on `caller`, which resolves early when the wall-clock
 * backstop wins. Releasing on `caller` would admit the next call's
 * `newContext`/`setInterruptHandler` against a runtime still mid-execution,
 * i.e. serialization would evaporate in exactly the case it exists for.
 */
interface QueuedRun<T> {
  /** What the caller awaits — may reject early on the wall-clock backstop. */
  caller: Promise<T>;
  /** Settles when the QuickJS computation is really done; never rejects. */
  settled: Promise<unknown>;
}

function enqueue<T>(lane: Lane, task: () => QueuedRun<T>): Promise<T> {
  const started = lane.queue.then(task, task);
  lane.queue = started.then(
    (handles) => handles.settled,
    () => undefined,
  );
  return started.then((handles) => handles.caller);
}

// --- safe SDK host bridge --------------------------------------------------
//
// Values cross the sandbox boundary as JSON strings only. Each host call
// returns a `{ ok: true, value }` or `{ ok: false, error }` envelope so the
// guest-side wrapper can throw a normal JS error without depending on
// quickjs-emscripten's own thrown-error-to-exception conversion semantics.

export type HostCall = (argsJson: string) => Promise<string>;

/**
 * Bounded collector behind the program's `logs`. QuickJS's memory limit covers
 * the guest heap only, so an unbounded host-side array is a way for guest code
 * to pressure the host — and everything in it ships back to the model.
 *
 * Guest lines and host notes are budgeted separately: host notes are the one
 * thing here we can't afford to drop (see `listDiagnostics`), so a chatty
 * program must not be able to evict them.
 */
interface SandboxLogs {
  guest: (line: string) => void;
  host: (note: string) => void;
  toArray: () => string[];
}

const createLogs = (): SandboxLogs => {
  const guestLines: string[] = [];
  const hostNotes: string[] = [];
  let droppedGuest = 0;
  let droppedHost = 0;

  const cap = (line: string) =>
    line.length > MAX_LOG_LINE_CHARS
      ? `${line.slice(0, MAX_LOG_LINE_CHARS)} … [line truncated]`
      : line;

  return {
    guest: (line) => {
      if (guestLines.length >= MAX_LOG_LINES) {
        droppedGuest += 1;
        return;
      }
      guestLines.push(cap(line));
    },
    host: (note) => {
      if (hostNotes.length >= MAX_LOG_LINES) {
        droppedHost += 1;
        return;
      }
      hostNotes.push(cap(note));
    },
    toArray: () => [
      ...guestLines,
      ...(droppedGuest > 0
        ? [
            `[logs truncated: ${droppedGuest} further console.log lines dropped]`,
          ]
        : []),
      ...hostNotes,
      ...(droppedHost > 0
        ? [`[logs truncated: ${droppedHost} further host notes dropped]`]
        : []),
    ],
  };
};

const toEnvelope = <T>(execute: () => Promise<T>): Promise<string> =>
  execute().then(
    (value) => JSON.stringify({ ok: true, value }),
    (error: unknown) =>
      JSON.stringify({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }),
  );

const callSdk = <TInput, TOutput>(
  schema: z.ZodType<TInput>,
  execute: (input: TInput) => ResultAsync<TOutput, Error>,
  argsJson: string,
): Promise<string> =>
  toEnvelope(async () => {
    const input = schema.parse(JSON.parse(argsJson));
    return execute(input).match(
      (value) => value,
      (error) => {
        throw error;
      },
    );
  });

/**
 * Host-side notes pushed into the program's `logs`, which `memory_query`
 * returns whatever the program itself does.
 *
 * This exists because a tool's self-correcting fields are invisible in code
 * mode. On a direct tool call the whole result goes back to the model, so
 * `availableTypes` lands for free; inside the sandbox the model only sees what
 * its own program returns — and a program that writes
 * `const { artifacts } = artifacts.list({ type: "journal" })` has already
 * discarded the hint that told it the type was wrong. Observed in the wild: a
 * guessed type cost four extra calls because the correction never reached the
 * model. Routing the note through `logs` needs no cooperation from the
 * generated code.
 */
const listDiagnostics = (
  input: ArtifactListInput,
  output: ArtifactListOutput,
): string[] => {
  const notes: string[] = [];
  if (input.type && output.artifacts.length === 0) {
    const available = output.availableTypes?.length
      ? ` Types that do exist: ${output.availableTypes.join(", ")}.`
      : "";
    notes.push(
      `[artifacts.list] type "${input.type}" matched 0 of ${output.total} artifacts.${available}`,
    );
  }
  if (output.artifacts.length > 0 && output.artifacts.length < output.total) {
    notes.push(
      `[artifacts.list] returned ${output.artifacts.length} of ${output.total} matching artifacts — for a count use artifacts.aggregate, for the whole set use artifacts.window; page with offset only if you really need rows past the window.`,
    );
  }
  return notes;
};

/**
 * Same reasoning as {@link listDiagnostics}: a window that silently dropped
 * rows would otherwise be folded into a confident wrong answer, since the
 * program's own return value is all the model sees.
 */
const windowDiagnostics = (
  input: ArtifactWindowInput,
  output: ArtifactWindowOutput,
): string[] =>
  output.truncated
    ? [
        `[artifacts.window] returned ${output.artifacts.length} of ${output.total} matching artifacts (limit ${input.limit}) — raise limit, narrow since/until, or use artifacts.aggregate if you only need counts.`,
      ]
    : [];

/**
 * Per-run I/O budget wrapper. Warns through `logs` before the hard stop, so a
 * program that stays under budget still gets the hint back to the model.
 */
const createCallBudget = (logs: SandboxLogs) => {
  let sdkCalls = 0;
  return (call: HostCall): HostCall =>
    (argsJson) => {
      sdkCalls += 1;
      if (sdkCalls === Math.floor(MAX_SDK_CALLS * 0.8)) {
        logs.host(
          `[sandbox] ${sdkCalls} of ${MAX_SDK_CALLS} SDK calls used — narrow the query or page with a larger limit.`,
        );
      }
      return sdkCalls > MAX_SDK_CALLS
        ? Promise.resolve(
            JSON.stringify({
              ok: false,
              error: `exceeded ${MAX_SDK_CALLS} SDK calls in one program — narrow the query or page with a larger limit`,
            }),
          )
        : call(argsJson);
    };
};

type Budgeted = ReturnType<typeof createCallBudget>;

/** Only the host-note sink is needed here; guest logging is wired centrally. */
type HostNotes = Pick<SandboxLogs, "host">;

/**
 * `graph_search` is exact name/alias lookup, not semantic search — the
 * single most common misreading of a "found: false" result (see #351's
 * investigation). A guest program that only checks `.entity` and moves on
 * never learns that; routing the correction through `logs` needs no
 * cooperation from the generated code, same reasoning as {@link listDiagnostics}.
 */
const graphSearchDiagnostics = (
  input: GraphSearchInput,
  output: GraphSearchOutput,
): string[] =>
  output.found
    ? []
    : [
        `[graph.search] "${input.query}" → no match — this is an exact entity name/alias lookup, not semantic search; try artifacts.search for a natural-language query instead.`,
      ];

const buildGraphCalls = (
  services: AgentToolServices,
  ctx: ToolCtx,
  logs: HostNotes,
  budgeted: Budgeted,
): Record<string, HostCall> => ({
  // No `asOf`: this resolves an entity by name, and entities carry no
  // validity window — only relations do. Point-in-time belongs on
  // graph_neighborhood.
  graph_search: budgeted((argsJson) =>
    callSdk(
      graphSearchInput,
      (input) =>
        executeGraphSearch(input, services, ctx).map((output) => {
          for (const note of graphSearchDiagnostics(input, output))
            logs.host(note);
          return output;
        }),
      argsJson,
    ),
  ),
  // Single-hop, and seed-relative (`neighbor`/`direction`). For deeper
  // walks use graph_subgraph rather than chaining this per entity — that
  // fan-out is what exhausts MAX_SDK_CALLS on large graphs.
  graph_neighborhood: budgeted((argsJson) =>
    callSdk(
      graphGetNeighborhoodInput,
      (input) => executeGraphGetNeighborhood(input, services, ctx),
      argsJson,
    ),
  ),
  graph_subgraph: budgeted((argsJson) =>
    callSdk(
      graphGetSubgraphInput,
      (input) => executeGraphGetSubgraph(input, services, ctx),
      argsJson,
    ),
  ),
  evidence_get: budgeted((argsJson) =>
    callSdk(
      graphGetEvidenceInput,
      (input) => executeGraphGetEvidence(input, services, ctx),
      argsJson,
    ),
  ),
});

const ALIAS_SNIPPET_CHARS = 300;

/**
 * `artifacts.search`'s canonical field is `results` (per-chunk hits with
 * full detail), but the tool's own docs used to describe a `{ artifacts,
 * total }` shape that never existed on this call — see #351. Rather than
 * just fix the prose, also make the shape it wrongly promised actually work,
 * so a program written against the old (wrong) docs, or against the
 * similarly-shaped `artifacts.list`, degrades gracefully instead of reading
 * `undefined`.
 */
type ArtifactSearchWithAlias = ArtifactSearchOutput & {
  artifacts: Array<{
    id: string;
    type: string;
    title: string;
    snippet: string;
  }>;
  total: number;
};

const withArtifactsAlias = (
  output: ArtifactSearchOutput,
): ArtifactSearchWithAlias => ({
  ...output,
  artifacts: output.results.map((r) => ({
    id: r.artifactId,
    type: r.artifactType,
    title: r.artifactTitle,
    snippet: r.content.slice(0, ALIAS_SNIPPET_CHARS),
  })),
  total: output.results.length,
});

/**
 * Surfaces the hit count (and how good the best hit was) on every call, not
 * just misses — a program that discards the return value after checking
 * `.length` still gets the signal, same reasoning as {@link listDiagnostics}.
 */
const searchDiagnostics = (
  input: ArtifactSearchInput,
  output: ArtifactSearchOutput,
): string[] => {
  if (output.results.length === 0) {
    return [
      `[artifacts.search] "${input.query}" → 0 hits — this is semantic vector search over content, not an exact lookup; a miss here doesn't mean the fact is absent, try graph.search for an exact entity name instead.`,
    ];
  }
  const distances = output.results
    .map((r) => r.distance)
    .filter((d): d is number => d !== null);
  const best = distances.length > 0 ? Math.min(...distances).toFixed(3) : "n/a";
  return [
    `[artifacts.search] "${input.query}" → ${output.results.length} hit(s) (best distance ${best})`,
  ];
};

const buildArtifactCalls = (
  services: AgentToolServices,
  ctx: ToolCtx,
  logs: HostNotes,
  budgeted: Budgeted,
): Record<string, HostCall> => ({
  // `artifacts.search` intentionally never requests graph context — that's
  // what artifact_search's own includeGraph flag / memory_search are for.
  artifacts_search: budgeted((argsJson) =>
    callSdk(
      artifactSearchInput,
      (input) =>
        executeArtifactSearch(
          { ...input, includeGraph: false },
          services,
          ctx,
        ).map((output) => {
          for (const note of searchDiagnostics(input, output)) logs.host(note);
          return withArtifactsAlias(output);
        }),
      argsJson,
    ),
  ),
  artifacts_list: budgeted((argsJson) =>
    callSdk(
      artifactListInput,
      (input) =>
        executeArtifactList(input, services, ctx).map((output) => {
          for (const note of listDiagnostics(input, output)) logs.host(note);
          return output;
        }),
      argsJson,
    ),
  ),
  artifacts_aggregate: budgeted((argsJson) =>
    callSdk(
      artifactAggregateInput,
      (input) => executeArtifactAggregate(input, services, ctx),
      argsJson,
    ),
  ),
  artifacts_window: budgeted((argsJson) =>
    callSdk(
      artifactWindowInput,
      (input) =>
        executeArtifactWindow(input, services, ctx).map((output) => {
          for (const note of windowDiagnostics(input, output)) logs.host(note);
          return output;
        }),
      argsJson,
    ),
  ),
  artifacts_get: budgeted((argsJson) =>
    callSdk(
      artifactGetInput,
      (input) => executeArtifactGet(input, services, ctx),
      argsJson,
    ),
  ),
});

const buildHostCalls = (
  args: SandboxRunArgs,
  logs: SandboxLogs,
): Record<string, HostCall> => {
  const budgeted = createCallBudget(logs);
  const extensionContext: SandboxExtensionContext = {
    services: args.services,
    ctx: args.ctx,
    note: logs.host,
    budgeted,
  };

  return {
    ...Object.assign(
      {},
      ...resolveExtensions(args).map((extension) =>
        extension.hostCalls(extensionContext),
      ),
    ),
    // Not budgeted: no I/O, and the log sink already caps what it can retain.
    console_log: (argsJson: string) => {
      logs.guest(z.string().parse(JSON.parse(argsJson)));
      return Promise.resolve(JSON.stringify({ ok: true, value: null }));
    },
  };
};

const resolveExtensions = (args: SandboxRunArgs): readonly SandboxExtension[] =>
  args.extensions ?? [memorySandboxExtension];

const injectHostFunction = (
  context: QuickJSAsyncContext,
  name: string,
  call: HostCall,
): void => {
  const fnHandle = context.newAsyncifiedFunction(
    name,
    async (argsHandle: QuickJSHandle) => {
      const argsJson = context.getString(argsHandle);
      const resultJson = await call(argsJson);
      return context.newString(resultJson);
    },
  );
  context.setProp(context.global, `__host_${name}`, fnHandle);
  fnHandle.dispose();
};

/**
 * Ergonomic guest-side wrappers over the raw `__host_*` bridge functions.
 * Calls are made without `await` — asyncified host functions look
 * synchronous to guest code (that's the point of QuickJS's asyncify build),
 * confirmed by the de-risking spike.
 */
const BASE_PRELUDE = `
function __call(name, args) {
  const res = JSON.parse(globalThis["__host_" + name](JSON.stringify(args)));
  if (!res.ok) throw new Error(res.error);
  return res.value;
}
globalThis.console = {
  log: (...args) => __call("console_log", args.map((a) => {
    try { return typeof a === "string" ? a : JSON.stringify(a); }
    catch { return String(a); }
  }).join(" ")),
};
`;

const MEMORY_SDK_PRELUDE = `
globalThis.artifacts = {
  search: (opts) => __call("artifacts_search", opts),
  list: (opts) => __call("artifacts_list", opts ?? {}),
  aggregate: (opts) => __call("artifacts_aggregate", opts),
  window: (opts) => __call("artifacts_window", opts ?? {}),
  get: (id, maxChars) => __call("artifacts_get", { artifactId: id, maxChars }),
};
globalThis.graph = {
  search: (query, type) => __call("graph_search", { query, type }),
  neighborhood: (entity_id, asOf) => __call("graph_neighborhood", { entityId: entity_id, asOf }),
  subgraph: (entity_id, hops, asOf) => __call("graph_subgraph", { entityId: entity_id, hops, asOf }),
};
globalThis.evidence = {
  get: (relation_id) => __call("evidence_get", { id: relation_id }),
};
`;

/** The read-only retrieval SDK — `memory_query`'s whole guest surface. */
export const memorySandboxExtension: SandboxExtension = {
  prelude: MEMORY_SDK_PRELUDE,
  hostCalls: ({ services, ctx, note, budgeted }) => ({
    ...buildArtifactCalls(services, ctx, { host: note }, budgeted),
    ...buildGraphCalls(services, ctx, { host: note }, budgeted),
  }),
};

const encoder = new TextEncoder();
const byteLength = (s: string) => encoder.encode(s).length;

/** Byte-exact cut; a severed codepoint decodes to U+FFFD rather than corrupting. */
const sliceBytes = (s: string, maxBytes: number) =>
  new TextDecoder().decode(encoder.encode(s).slice(0, maxBytes));

/**
 * QuickJS error objects carry a `stack` whose first frame has the guest line
 * number — worth keeping, since a bare message gives the model nothing to
 * locate the fault by.
 */
interface GuestError {
  name?: string;
  message?: string;
  stack?: string;
}

const formatGuestError = (dumped: GuestError): string => {
  const message = dumped.message ?? JSON.stringify(dumped);
  const frame = dumped.stack
    ?.split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return frame ? `${message} (${frame})` : message;
};

async function runInFreshContext(
  runtime: QuickJSAsyncRuntime,
  args: SandboxRunArgs,
): Promise<SandboxRunResult> {
  const start = Date.now();
  const logs = createLogs();
  runtime.setMemoryLimit(MEMORY_LIMIT_BYTES);
  runtime.setMaxStackSize(MAX_STACK_SIZE_BYTES);
  runtime.setInterruptHandler(
    shouldInterruptAfterDeadline(Date.now() + args.timeoutMs),
  );

  const context = runtime.newContext();
  try {
    for (const [name, call] of Object.entries(buildHostCalls(args, logs))) {
      injectHostFunction(context, name, call);
    }

    const prelude = [
      BASE_PRELUDE,
      ...resolveExtensions(args).map((extension) => extension.prelude),
    ].join("\n");
    const preludeResult = await context.evalCodeAsync(prelude);
    if (preludeResult.error) {
      const dumped = context.dump(preludeResult.error);
      preludeResult.error.dispose();
      throw new Error(`sandbox prelude failed: ${JSON.stringify(dumped)}`);
    }
    preludeResult.value.dispose();

    const wrapped = `(function () {\n${args.code}\n})()`;
    const evalResult = await context.evalCodeAsync(wrapped);
    if (evalResult.error) {
      const dumped = context.dump(evalResult.error) as GuestError;
      evalResult.error.dispose();
      throw new Error(formatGuestError(dumped));
    }
    const dumped = context.dump(evalResult.value);
    evalResult.value.dispose();

    const json = JSON.stringify(dumped) ?? "null";
    const truncated = byteLength(json) > MAX_RESULT_BYTES;
    return {
      result: truncated ? sliceBytes(json, MAX_RESULT_BYTES) : dumped,
      logs: logs.toArray(),
      truncated,
      durationMs: Date.now() - start,
    };
  } finally {
    context.dispose();
  }
}

/**
 * Hold the queue slot until the QuickJS computation itself settles, so the
 * next call never reconfigures a runtime that is still executing. If it never
 * does, poison the runtime rather than wedge the queue.
 *
 * Head-of-line blocking is the deliberate trade here: one wedged run stalls
 * every other workspace until the abandon deadline. That's correctness over
 * availability — the alternative is the bug this replaced, where a second run
 * reconfigured a live runtime. Don't "optimize" the wait back out.
 */
const settleGuard = (
  run: Promise<unknown>,
  args: SandboxRunArgs,
  lane: Lane,
) => {
  const abandonMs = args.timeoutMs + TIMEOUT_GRACE_MS + ABANDON_GRACE_MS;
  const tool = laneName(args);
  return Promise.race([
    run.then(
      () => undefined,
      () => undefined,
    ),
    new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        logger.error(
          {
            tool,
            workspaceId: args.ctx.workspaceId,
            traceId: args.ctx.traceId,
            abandonMs,
          },
          "sandbox abandoned a wedged run; rebuilding runtime",
        );
        poisonRuntime(lane);
        resolve();
      }, abandonMs);
      timer.unref?.();
      run.then(
        () => clearTimeout(timer),
        () => clearTimeout(timer),
      );
    }),
  ]);
};

const DEFAULT_LANE = "memory_query";
const laneName = (args: SandboxRunArgs): string => args.lane ?? DEFAULT_LANE;

export const runSandbox = (args: SandboxRunArgs): Promise<SandboxRunResult> => {
  const tool = laneName(args);
  const lane = getLane(tool);

  return enqueue(lane, () => {
    const start = Date.now();

    const run = getRuntime(lane).then((runtime) => {
      lane.runsSinceInit += 1;
      if (lane.runsSinceInit % RUN_LOG_INTERVAL === 0) {
        // No recycle strategy exists (the runtime is never disposed); this is
        // the signal that would tell us one is needed.
        logger.info(
          { tool, runsSinceInit: lane.runsSinceInit },
          "sandbox runtime run count",
        );
      }
      return runInFreshContext(runtime, args);
    });

    const timeout = new Promise<never>((_, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`${tool} timed out after ${args.timeoutMs}ms`)),
        args.timeoutMs + TIMEOUT_GRACE_MS,
      );
      timer.unref?.();
      run.then(
        () => clearTimeout(timer),
        () => clearTimeout(timer),
      );
    });

    const caller = Promise.race([run, timeout])
      .then((result) => {
        logger.info(
          {
            tool,
            workspaceId: args.ctx.workspaceId,
            traceId: args.ctx.traceId,
            durationMs: Date.now() - start,
            truncated: result.truncated,
            outcome: "ok",
          },
          "sandbox run",
        );
        return result;
      })
      .catch((error: unknown) => {
        logger.warn(
          {
            tool,
            workspaceId: args.ctx.workspaceId,
            traceId: args.ctx.traceId,
            durationMs: Date.now() - start,
            outcome: "error",
            error: error instanceof Error ? error.message : String(error),
          },
          "sandbox run failed",
        );
        throw error;
      });

    return { caller, settled: settleGuard(run, args, lane) };
  });
};

export const runSandboxSafe = (args: SandboxRunArgs) =>
  tryAsync(runSandbox(args));
