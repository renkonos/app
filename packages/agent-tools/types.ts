import type { ResultAsync } from "@onrails/result";
import type { BrowserDriver } from "@renkonos/browser";
import type { Settings } from "@renkonos/core";
import type {
  ExtractionService,
  GraphService,
  ResolutionService,
} from "@renkonos/graph";
import type { IngestionService } from "@renkonos/ingestion";
import type { SearchService } from "@renkonos/search";
import type {
  ArtifactRepository,
  ChunkRepository,
  EntityRepository,
  EvalRunRepository,
  IngestionJobRepository,
  LlmModelRepository,
  WorkspaceDriftRepository,
  WorkspaceRepository,
} from "@renkonos/storage";
import type { WebFetcher, WebSearchProvider } from "@renkonos/web";
import type { z } from "zod";

/**
 * Per-call execution context. Every shared executor receives this so that
 * cancellation, profile scoping, and tracing flow through uniformly from any
 * adapter (MCP, dashboard agent, server fns).
 */
export interface ToolCtx {
  workspaceId: string;
  signal?: AbortSignal;
  traceId?: string;
  /**
   * Progress sink for executors that block on real work rather than a quick
   * query. Adapters that can stream to the caller (MCP over Streamable HTTP)
   * supply it; everyone else leaves it undefined and the calls are no-ops.
   */
  onProgress?: (update: ToolProgress) => void;
}

/** One progress tick, shaped after MCP's `notifications/progress` params. */
export type ToolProgress = {
  /** Units of work done so far; must increase across ticks. */
  progress: number;
  /** Total units when known. Omitted for open-ended waits. */
  total?: number;
  message?: string;
};

/**
 * Aggregate of all RenkonOS services a shared executor may need. Adapters
 * compose this once and pass the same object to every tool's `execute`.
 */
export interface AgentToolServices {
  ingestionService: IngestionService;
  ingestionJobRepo: IngestionJobRepository;
  artifactRepo: ArtifactRepository;
  /** Backs artifact_get_chunks' ordered chunk-range reads. */
  chunkRepo: ChunkRepository;
  searchService: SearchService;
  extractionService: ExtractionService;
  graphService: GraphService;
  resolutionService: ResolutionService;
  entityRepo: EntityRepository;
  workspaceRepo: WorkspaceRepository;
  /** Backs the `workspace_drift` tool's since-timestamp query. */
  workspaceDriftRepo: WorkspaceDriftRepository;
  /** Used by ingest tools to preflight-validate embedding/extraction models. */
  llmModelRepo: LlmModelRepository;
  /** Persisted `eval_runs` for the eval reviewer tools. */
  evalRunRepo: EvalRunRepository;
  /**
   * Configured web search backend, absent when no provider/credential is set.
   * Optional rather than required because search is a third-party dependency
   * an instance may legitimately run without — `web_search` reports it as
   * unconfigured instead of every adapter having to fake one.
   */
  webSearch?: WebSearchProvider;
  /**
   * SSRF-hardened page fetcher for ephemeral reads (`web_fetch`). Optional so
   * adapters that haven't wired outbound HTTP yet degrade with a clear
   * message instead of every test stub having to fake one.
   */
  webFetcher?: WebFetcher;
  /**
   * Headless-browser driver, absent where no Chromium is reachable. Same
   * reasoning as `webSearch`: `browser_run` degrades to a clear message.
   */
  browser?: BrowserDriver;
  settings: Settings;
}

/**
 * Canonical shape for a RenkonOS capability.
 *
 * - `input` and `output` are Zod schemas; adapters may convert them to
 *   protocol-specific shapes (JSON Schema for the chat agent / MCP).
 * - `execute` is a pure function over `(args, services, ctx)`; protocol
 *   awareness lives in adapters.
 */
export interface SharedTool<
  TInput extends z.ZodTypeAny = z.ZodTypeAny,
  TOutput extends z.ZodTypeAny = z.ZodTypeAny,
> {
  name: string;
  description: string;
  input: TInput;
  output: TOutput;
  /**
   * Whether the executor mutates persistent state. This is a factual property
   * of what `execute` does, independent of any approval policy — every tool
   * that writes through a repository/service must set this. Used by the
   * registry guard test to catch flags drifting out of sync with behavior.
   */
  writes: boolean;
  /**
   * Whether HITL adapters should gate this tool behind user approval. Implies
   * `writes` (gating a read-only tool is meaningless). A tool may `write`
   * without being `mutating` when the write is intentionally ungated (e.g.
   * low-stakes telemetry); those exceptions are pinned by the guard test.
   */
  mutating: boolean;
  /**
   * Whether repeating the call with the same arguments leaves the store in the
   * same state. Only meaningful for writers — surfaced to MCP hosts as
   * `idempotentHint` so a retry can be offered without a fresh approval.
   */
  idempotent?: boolean;
  /**
   * Whether the executor reaches systems outside RenkonOS's own store (the
   * public internet). Surfaced to MCP hosts as `openWorldHint`.
   */
  openWorld?: boolean;
  /**
   * Per-tool wall-clock budget in ms, overriding `settings.agent.toolTimeoutMs`.
   * Set it on the few executors that legitimately block far longer than a
   * conversational tool call — the queued-ingestion tools poll for a terminal
   * job for up to `DEFAULT_WAIT_TIMEOUT_MS` (5 min) — so the generic deadline
   * doesn't cancel work that is progressing normally.
   */
  timeoutMs?: number;
  /**
   * Worked examples of a valid call, shown to the model alongside the input
   * schema. Small local models infer argument shape far better from one
   * concrete call than from a JSON Schema, so add these to tools whose inputs
   * are easy to get wrong (filter combinations, sandbox source, ids).
   *
   * Typed as `z.input<TInput>` — the pre-parse shape the model actually sends,
   * so defaulted fields stay optional — which makes an example that drifts from
   * the schema a compile error rather than a silently misleading hint. Adapters
   * decide how to deliver them: the dashboard agent forwards them as the AI
   * SDK's `inputExamples` (inlined into the description for providers with no
   * native field); MCP hosts ignore them.
   */
  inputExamples?: readonly z.input<TInput>[];
  execute: (
    args: z.infer<TInput>,
    services: AgentToolServices,
    ctx: ToolCtx,
  ) => ResultAsync<z.infer<TOutput>, Error>;
}

export type SharedToolInput<T extends SharedTool> = z.infer<T["input"]>;
export type SharedToolOutput<T extends SharedTool> = z.infer<T["output"]>;

/**
 * Budget for the handful of tools that block on real work rather than on a
 * quick query: the queued-ingestion pollers (5 min internal wait) and
 * in-process graph extraction over every chunk of an artifact. Sized above
 * their own internal timeouts so the wrapper's deadline is the outer bound,
 * not the one that fires first.
 */
export const LONG_RUNNING_TOOL_TIMEOUT_MS = 6 * 60_000;

/**
 * Builds a `SharedTool`, inferring its input/output generics from the literal.
 * Lets each tool live in one file as a single `defineTool({...})` call instead
 * of a hand-annotated `SharedTool<typeof input, typeof output>` object plus a
 * fan of re-exports — and keeps the canonical tool shape defined in one place.
 */
export const defineTool = <
  TInput extends z.ZodTypeAny,
  TOutput extends z.ZodTypeAny,
>(
  tool: SharedTool<TInput, TOutput>,
): SharedTool<TInput, TOutput> => tool;
