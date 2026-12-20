import { z } from "zod";
import { DEFAULT_WORKSPACE_ID } from "../domain/workspace";
import {
  InferenceProviderSchema,
  type InferenceProviderType,
} from "../llm/inference-provider";

export { InferenceProviderSchema, type InferenceProviderType };

/**
 * Default per-request timeout (ms) for provider HTTP calls. Without a bound, a
 * hung provider (stalled local Ollama, unresponsive OpenRouter edge) makes
 * `chat`/`embed` hang forever. 120s is generous for slow completions while
 * still guaranteeing the call eventually fails. Override per-deployment via
 * `inference.requestTimeoutMs` / `RENKONOS_PROVIDER_REQUEST_TIMEOUT_MS`.
 */
export const DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS = 120_000;

/**
 * Default hybrid-fusion parameters (Reciprocal Rank Fusion over the vector,
 * lexical, and graph branches). The vector branch is the high-precision signal;
 * lexical and graph are noisier auxiliaries that mainly add recall and break
 * ties. Equal weighting (the textbook RRF default) let two weak branches stack
 * RRF mass and demote a vector-only relevant doc — on the HotPotQA per-arm eval
 * (#138) that dropped hybrid Recall@2 to 47% vs vector's 75%. Weighting vector
 * ~33× the auxiliaries, with a sharper K, restores hybrid to parity (R@2 75%,
 * nDCG@10 0.926) while keeping the auxiliaries as low-weight recall/tie-break
 * contributors. Tunable per-deployment as branch quality changes.
 */
export const DEFAULT_FUSION = {
  rrfK: 20,
  vectorWeight: 1,
  lexicalWeight: 0.03,
  graphWeight: 0.03,
} as const;

/**
 * Default graph-traversal parameters. `mode: "bfs"` is the existing max-wins
 * weighted BFS (`traversal.ts#walkRelationScores`): fast, deterministic, but
 * a node keeps only its single best path-in, so independent corroborating
 * paths don't compound. `mode: "ppr"` (`ppr.ts#personalizedPageRankScores`)
 * power-iterates a restart distribution seeded at the query-matched entities
 * across the local subgraph instead — mass accumulates through corroborating
 * paths and damps through hub nodes, the standard multi-hop KG-RAG technique
 * (HippoRAG). Opt-in: defaults keep the BFS walk until a HotPotQA per-arm run
 * shows PPR wins on this corpus. `restartProbability`/`iterations`/`tolerance`
 * only apply in `"ppr"` mode; the hop radius is shared with the BFS walk
 * (`GRAPH_EXPANSION_HOPS` in search-service.ts) so the two modes explore the
 * same ego graph and only the propagation algorithm differs.
 */
export const DEFAULT_GRAPH_TRAVERSAL = {
  mode: "bfs",
  restartProbability: 0.15,
  iterations: 20,
  tolerance: 1e-4,
} as const;

export const LogLevelSchema = z.enum([
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
]);
export type LogLevel = z.infer<typeof LogLevelSchema>;

const McpClientPolicySchema = {
  /**
   * Explicit allowlist of remote tool names permitted to run as mutating
   * (write) calls. Fail-closed: any tool not listed here executes read-only
   * regardless of the server's own `readOnlyHint`/`destructiveHint`
   * annotations — those are informational hints per the MCP spec (see ADR
   * 0005), not a trust boundary a remote server can self-declare into.
   */
  allowWrites: z.array(z.string()).default([]),
};

const McpClientStdioSchema = z.object({
  transport: z.literal("stdio"),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).optional(),
  ...McpClientPolicySchema,
});

const McpClientHttpSchema = z.object({
  transport: z.literal("http"),
  url: z.string().url(),
  headers: z.record(z.string(), z.string()).optional(),
  ...McpClientPolicySchema,
});

export const McpClientConfigSchema = z.discriminatedUnion("transport", [
  McpClientStdioSchema,
  McpClientHttpSchema,
]);
export type McpClientConfig = z.infer<typeof McpClientConfigSchema>;

export const SettingsSchema = z.object({
  // --- Global Defaults ---
  ollamaHost: z.string().url().default("http://localhost:11434"),
  databaseUrl: z
    .string()
    .default(
      () =>
        process.env.DATABASE_URL ??
        "postgres://postgres:postgres@localhost:5432/postgres",
    ),
  defaultWorkspaceId: z.uuid().default(DEFAULT_WORKSPACE_ID),
  mcpPort: z.number().int().positive().default(4861),
  apiKey: z.string().optional(),
  logLevel: LogLevelSchema.default("info"),
  searchMinScore: z.number().optional(),

  /**
   * Optional cross-encoder rerank stage for search. When set, the
   * SearchService reranks the hybrid retriever's top candidates through a
   * TEI-compatible `/rerank` sidecar (e.g. `bge-reranker-base` served by
   * Hugging Face text-embeddings-inference) before truncating to the
   * requested limit. Left unset, search runs as plain hybrid
   * (vector + lexical + graph) with no rerank — the stage is purely
   * additive and degrades to the base ranking on any sidecar error.
   * Configured via RENKONOS_RERANKER_URL + RENKONOS_RERANKER_TOKEN.
   */
  reranker: z
    .object({
      url: z.string().url(),
      token: z.string().min(1),
      /** Model id the sidecar serves; omit to use the sidecar's default. */
      model: z.string().optional(),
      /**
       * Hybrid candidates fed to the reranker per query. Capped to 32 by
       * default — TEI's `max_client_batch_size` defaults to 32 and rejects
       * larger batches with HTTP 413, which previously degraded silently to
       * the base hybrid ranking on every request above that size.
       */
      topN: z.number().int().positive().default(32),
    })
    .optional(),

  /**
   * Optional Splink entity-resolution sidecar. When set, `suggestMerges` adds
   * Splink's Fellegi-Sunter probabilistic candidate pairs (scored + explained)
   * to the existing normalized-key and pgvector merge suggestions, deduped by
   * the shared `bestByPair` path. Left unset, merge suggestions run on the
   * heuristic + embedding paths unchanged — the source is purely additive and
   * degrades to those on any sidecar error. Configured via
   * RENKONOS_SPLINK_URL + RENKONOS_SPLINK_TOKEN.
   */
  resolution: z
    .object({
      sidecar: z
        .object({
          url: z.string().url(),
          token: z.string().min(1),
          /**
           * Match-probability floor. Splink pairs at or above this are kept;
           * below it they are dropped before merging into the suggestions.
           */
          threshold: z.number().min(0).max(1).default(0.7),
        })
        .optional(),
    })
    .optional(),

  /**
   * Hybrid-fusion (RRF) weighting across the vector / lexical / graph branches.
   * Defaults weight vector well above the noisier auxiliaries so a vector-only
   * relevant doc isn't demoted by two weak branches stacking RRF mass (#138).
   * `graphResonance` re-enables the legacy multiplier that boosts chunks found
   * in multiple branches; it is off by default because it reintroduces exactly
   * that demotion on multi-hop retrieval — opt in only where branch agreement
   * is a trustworthy relevance signal. See DEFAULT_FUSION.
   */
  fusion: z
    .object({
      rrfK: z.number().int().positive().default(DEFAULT_FUSION.rrfK),
      vectorWeight: z
        .number()
        .nonnegative()
        .default(DEFAULT_FUSION.vectorWeight),
      lexicalWeight: z
        .number()
        .nonnegative()
        .default(DEFAULT_FUSION.lexicalWeight),
      graphWeight: z.number().nonnegative().default(DEFAULT_FUSION.graphWeight),
      graphResonance: z.boolean().default(false),
    })
    .default({
      rrfK: DEFAULT_FUSION.rrfK,
      vectorWeight: DEFAULT_FUSION.vectorWeight,
      lexicalWeight: DEFAULT_FUSION.lexicalWeight,
      graphWeight: DEFAULT_FUSION.graphWeight,
      graphResonance: false,
    }),

  /**
   * Graph-branch traversal algorithm: `"bfs"` (default) is the existing
   * max-wins weighted walk; `"ppr"` is Personalized PageRank over the same
   * ego graph. See DEFAULT_GRAPH_TRAVERSAL.
   */
  graphTraversal: z
    .object({
      mode: z.enum(["bfs", "ppr"]).default(DEFAULT_GRAPH_TRAVERSAL.mode),
      restartProbability: z
        .number()
        .min(0)
        .max(1)
        .default(DEFAULT_GRAPH_TRAVERSAL.restartProbability),
      iterations: z
        .number()
        .int()
        .positive()
        .default(DEFAULT_GRAPH_TRAVERSAL.iterations),
      tolerance: z
        .number()
        .positive()
        .default(DEFAULT_GRAPH_TRAVERSAL.tolerance),
    })
    .default({ ...DEFAULT_GRAPH_TRAVERSAL }),

  // --- Agentic Chat Loop ---
  agent: z
    .object({
      /**
       * Hard cap on the number of LLM steps the chat agent will take per
       * user turn. Each step may include zero or more tool calls. Used by
       * the AI SDK's `stopWhen: stepCountIs(N)` guard.
       */
      maxIterations: z.number().int().positive().default(10),
      /**
       * When true, mutating tools (ingest/extract/merge) pause for explicit
       * user approval before executing. Implemented via the AI SDK's
       * `needsApproval` hook; durable HITL state is `messages.status =
       * 'awaiting_approval'`.
       */
      confirmMutations: z.boolean().default(true),
      /**
       * When true, mutating tools are hard-blocked in the same agent turn
       * after a retrieval tool returns untrusted content. Independent of the
       * model following system-prompt rules or `confirmMutations` approval.
       */
      blockMutationsAfterRetrieval: z.boolean().default(true),
      /**
       * Wall-clock budget for a single tool call. A hung executor otherwise
       * pins the turn open forever: the SDK waits on `execute`, no terminal
       * step is reached, and the assistant row stays `streaming`. Tools that
       * legitimately block longer (queued ingestion, graph extraction)
       * override it via `SharedTool.timeoutMs`.
       */
      toolTimeoutMs: z.number().int().positive().default(120_000),
      /**
       * Tools withheld from the in-app chat agent, by name. An opt-out list
       * rather than an allowlist so a newly added capability is available by
       * default — the same way the hardcoded surface behaved — and only the
       * ones an operator has deliberately switched off stay off.
       *
       * Scope is the dashboard agent only; MCP clients are governed by their
       * own issued key's `allowedTools`.
       */
      disabledTools: z.array(z.string()).default([]),
      /**
       * Age at which an assistant row still marked `streaming` is treated as
       * orphaned by the boot reaper. Must stay comfortably above the longest
       * realistic turn (iteration cap × slowest tool), because the reaper
       * keys off the row's creation time — i.e. turn start, not last activity.
       */
      staleStreamingMs: z
        .number()
        .int()
        .positive()
        .default(60 * 60_000),
      /**
       * Served context window, overriding whatever the catalog holds.
       *
       * Required for Ollama: its catalog rows carry no `contextLength`, because
       * the served window is a runtime setting (`num_ctx`) rather than a
       * property of the model tag — so without this, compaction has no budget
       * and stays disabled. Set it to what the runtime actually serves; too
       * high and the provider silently truncates the prompt instead of letting
       * compaction elide.
       */
      contextLength: z.number().int().positive().optional(),
      /**
       * Fraction of the model's usable context at which history compaction
       * starts eliding old tool results. Usable context is the resolved
       * context window minus `compactionReserveTokens`.
       */
      compactionThreshold: z.number().positive().max(1).default(0.7),
      /**
       * Fraction of usable context compaction aims for once triggered. Below
       * `compactionThreshold` on purpose: compacting only just under the
       * trigger would re-trigger next turn, moving the elision watermark
       * every turn and invalidating the provider's cached prompt prefix.
       */
      compactionTargetRatio: z.number().positive().max(1).default(0.5),
      /**
       * Headroom held back from `contextLength` for the system prompt, the
       * tool schemas and the response — none of which are part of the
       * message history being measured.
       *
       * Sized from the real surface rather than guessed: the registry's tool
       * descriptions and input schemas are ~7.2k tokens and the system prompt
       * ~1.4k, so ~8.6k is spent before the model reads a single message. The
       * default leaves roughly 3.5k on top for the response, which a model
       * that emits reasoning tokens will use. Deployments that trim the tool
       * set can lower it; the cost of setting it too low is that compaction
       * believes in room that isn't there and the provider truncates instead.
       */
      compactionReserveTokens: z.number().int().positive().default(12_288),
      /**
       * Most recent tool results never elided: the working set of the turn in
       * progress, which the model is most likely to still be reasoning over.
       */
      keepRecentToolResults: z.number().int().nonnegative().default(3),
      /**
       * Optional override for the agent's completion model. When unset,
       * falls back to `inference.<provider>.completionModel`. Lets users
       * pin a tool-calling-capable model (e.g. `qwen2.5:7b`) without
       * changing the global default used by extraction.
       */
      completionModel: z.string().optional(),
    })
    .default({
      maxIterations: 10,
      confirmMutations: true,
      blockMutationsAfterRetrieval: true,
      toolTimeoutMs: 120_000,
      disabledTools: [],
      staleStreamingMs: 60 * 60_000,
      compactionThreshold: 0.7,
      compactionTargetRatio: 0.5,
      compactionReserveTokens: 12_288,
      keepRecentToolResults: 3,
    }),

  // --- Structured Inference Config ---
  inference: z
    .object({
      /**
       * Default provider for both embedding and completion when no
       * task-specific override is set.
       */
      provider: InferenceProviderSchema.default("ollama"),
      /**
       * Optional per-task overrides. When unset, the value of `provider`
       * is used. Setting these to different providers enables hybrid mode
       * (e.g. local Ollama embeddings + cloud OpenRouter completion).
       */
      embeddingProvider: InferenceProviderSchema.optional(),
      completionProvider: InferenceProviderSchema.optional(),
      /**
       * Per-request timeout (ms) for provider HTTP calls (chat/embed), applied
       * across Ollama / OpenRouter / OpenAI-compatible. Bounds a stalled
       * provider while letting slow-but-valid completions finish; raise it when
       * a large model would otherwise abort and silently drop entities.
       * Override via `RENKONOS_PROVIDER_REQUEST_TIMEOUT_MS`.
       */
      requestTimeoutMs: z
        .number()
        .int()
        .positive()
        .default(DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS),
      ollama: z
        .object({
          host: z.string().url().optional(),
          embeddingModel: z.string().optional(),
          completionModel: z.string().optional(),
        })
        .optional(),
      openrouter: z
        .object({
          apiKey: z.string().optional(),
          embeddingModel: z.string().optional(),
          completionModel: z.string().optional(),
        })
        .optional(),
      openaiCompatible: z
        .object({
          baseUrl: z.string().url().optional(),
          apiKey: z.string().optional(),
          embeddingModel: z.string().optional(),
          completionModel: z.string().optional(),
        })
        .optional(),
      /**
       * Claude Code CLI in headless mode (`claude -p`). Completion only:
       * embeddings must route to another provider. `binaryPath` defaults to
       * `claude` on PATH; an unset `completionModel` uses the CLI's default.
       * `apiKey` (BYOK) runs the CLI with `--bare` on that Anthropic API key;
       * unset, it uses the CLI's own login.
       */
      claudeCli: z
        .object({
          binaryPath: z.string().min(1).optional(),
          completionModel: z.string().optional(),
          apiKey: z.string().optional(),
        })
        .optional(),
      /**
       * Per-task knobs for graph extraction in the ingestion pipeline.
       * Separated from `agent` (chat-loop config) so the worker can use
       * a smaller / faster model for entity-relation extraction without
       * affecting the dashboard's chat agent. Both fields are optional;
       * when unset, extraction falls back to the provider's default
       * completion model and concurrency 4.
       */
      extraction: z
        .object({
          provider: InferenceProviderSchema.optional(),
          model: z.string().optional(),
          concurrency: z.number().int().positive().optional(),
          /**
           * Optional GLiNER+GLiREL extraction sidecar (#165). When set, the
           * ingestion worker runs zero-shot entity/relation extraction through
           * this HTTP service and merges high-confidence spans with the LLM
           * extractor, which stays the fallback for low-confidence/error
           * cases. Unset → the LLM path runs unchanged. Configured via
           * RENKONOS_EXTRACTION_SIDECAR_URL + _TOKEN.
           */
          sidecar: z
            .object({
              url: z.string().url(),
              token: z.string().min(1),
              /** Model id the sidecar serves; omit to use its default. */
              model: z.string().optional(),
              /**
               * Confidence floor. Sidecar spans/pairs at or above this are
               * kept; below it (or on any sidecar error) the chunk falls
               * through to the LLM extractor and results are merged.
               */
              threshold: z.number().min(0).max(1).default(0.5),
            })
            .optional(),
        })
        .optional(),
      /**
       * Per-task knobs for the embedding phase. Mirrors `extraction`'s
       * shape. When unset, `embedAndPersistPartial` falls back to
       * batch size 32 (one `embedBatch` POST per batch instead of one
       * per chunk).
       */
      embedding: z
        .object({
          batchSize: z.number().int().positive().optional(),
        })
        .optional(),
    })
    // The Claude CLI cannot embed: fail at load, not on the first embed call.
    .refine((i) => (i.embeddingProvider ?? i.provider) !== "claude-cli", {
      message:
        "claude-cli cannot embed; set inference.embeddingProvider to another provider",
      path: ["embeddingProvider"],
    })
    .default({
      provider: "ollama",
      requestTimeoutMs: DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS,
    }),

  // --- Web Ingestion ---
  web: z
    .object({
      /**
       * Allow web fetches to resolve to private/loopback IPs. Off by
       * default (SSRF guard); set RENKONOS_ALLOW_PRIVATE_FETCH=1 in
       * local dev when crawling localhost or LAN endpoints.
       */
      allowPrivateFetch: z.boolean().default(false),
      /**
       * When set, the IngestionService delegates Readability/Turndown
       * work to the `apps/web-extractor` HTTP sidecar instead of running
       * it in-process. The worker process opts in by setting both
       * `RENKONOS_WEB_EXTRACTOR_URL` and `RENKONOS_WEB_EXTRACTOR_TOKEN`;
       * the dashboard inline path bypasses this by passing an explicit
       * in-process `webFetcher` to the IngestionService constructor.
       */
      extractorService: z
        .object({
          url: z.string().url(),
          token: z.string().min(1),
        })
        .optional(),
      /**
       * Backend for the `web_search` tool and the browser sandbox's
       * `search.web(...)`. `provider: "none"` (the default when no credential
       * is configured) makes both report search as unconfigured rather than
       * failing at call time. Credentials stay server-side — they are never
       * part of a tool result.
       */
      search: z
        .object({
          provider: z
            .union([
              z.literal("none"),
              z.literal("brave"),
              z.literal("tavily"),
              z.literal("searxng"),
            ])
            .default("none"),
          apiKey: z.string().min(1).optional(),
          /** SearXNG instance base URL; ignored by the hosted providers. */
          baseUrl: z.string().url().optional(),
          /** Ceiling on `limit`, whatever a single query asks for. */
          maxResults: z.number().int().positive().max(50).default(10),
        })
        .default({ provider: "none", maxResults: 10 }),
    })
    .default({
      allowPrivateFetch: false,
      search: { provider: "none", maxResults: 10 },
    }),

  /**
   * Headless Chromium behind the `browser_run` tool. Chromium is launched
   * lazily on the first sandbox program that touches `browser.*`, so an
   * instance where no browser is installed pays nothing and reports a clear
   * launch error if a program asks for one.
   *
   * Two backends (#438): `belt` runs one `belt webdriver` process, so one
   * Chromium, per session, and nothing while no session is open; `cdp`
   * connects to the browserless sidecar. Unset → `cdp` when `cdpEndpoint` is
   * set, else `belt`.
   */
  browser: z
    .object({
      /** Off → the tool is not registered at all on this instance. */
      enabled: z.boolean().default(true),
      backend: z.enum(["belt", "cdp"]).optional(),
      headless: z.boolean().default(true),
      /** `belt` backend: the belt webdriver executable. */
      beltPath: z.string().min(1).default("belt-webdriver"),
      /**
       * `belt` backend: Chromium binary passed as `--browser`. Unset → belt
       * finds an installed one. `chrome-headless-shell` uses the least memory.
       */
      executablePath: z.string().min(1).optional(),
      /**
       * CDP endpoint of the `browser` sidecar. Set → the driver connects there
       * instead of launching in-process, which is the only shape that both
       * keeps Chromium out of the app image and keeps a hostile page's renderer
       * sandboxed: the app containers run as root, where Chromium refuses to
       * sandbox at all.
       */
      cdpEndpoint: z.string().min(1).optional(),
      /** Token the sidecar validates (browserless `TOKEN`), sent as `?token=`. */
      cdpToken: z.string().min(1).optional(),
      /**
       * Sessions kept warm between calls. Sandbox programs are serialized on
       * their own lane, so this bounds memory, not concurrency. Unset → 4 for
       * `cdp` (a context is ~100MB) and 1 for `belt` (a whole Chromium each).
       */
      maxSessions: z.number().int().positive().max(16).optional(),
      /** Close a session left untouched for this long. */
      idleTimeoutMs: z
        .number()
        .int()
        .positive()
        .default(5 * 60_000),
      /** Per-navigation ceiling, matching Playwright's own default. */
      navigationTimeoutMs: z.number().int().positive().default(30_000),
    })
    .default({
      enabled: true,
      headless: true,
      beltPath: "belt-webdriver",
      idleTimeoutMs: 5 * 60_000,
      navigationTimeoutMs: 30_000,
    }),

  /**
   * Optional local voice sidecars for the dashboard chat (#191). Each block is
   * purely additive: unset → the dashboard renders no voice controls and chat
   * behaves exactly as before. `tts.sidecar` is the Kyutai pocket-tts service
   * that speaks streamed assistant replies; configured via
   * RENKONOS_TTS_SIDECAR_URL + _TOKEN. The token stays server-side — the
   * browser calls a dashboard proxy route, never the sidecar directly.
   */
  voice: z
    .object({
      tts: z
        .object({
          sidecar: z
            .object({
              url: z.string().url(),
              token: z.string().min(1),
              /** Default voice name; omit to use the sidecar's own default. */
              voice: z.string().optional(),
            })
            .optional(),
        })
        .optional(),
      /**
       * whisper.cpp dictation service that transcribes composer push-to-talk;
       * configured via RENKONOS_STT_SIDECAR_URL + _TOKEN. Token stays
       * server-side — the browser posts audio to a dashboard proxy route.
       */
      stt: z
        .object({
          sidecar: z
            .object({
              url: z.string().url(),
              token: z.string().min(1),
            })
            .optional(),
        })
        .optional(),
    })
    .optional(),

  /**
   * Outbound MCP client connections (#code-mode). Each entry lets the
   * dashboard agent consume tools from an external MCP server (stdio child
   * process or streamable-HTTP endpoint), keyed by a user-chosen client id.
   * Empty by default — the agent has no remote tools until one is
   * configured. Secrets live in `env`/`headers`; kept out of
   * `PublicSettingsSchema` by omission, same as `apiKey`/`reranker.token`.
   */
  mcpClients: z.record(z.string(), McpClientConfigSchema).default({}),
});

export type Settings = z.infer<typeof SettingsSchema>;

/**
 * Non-secret projection of Settings, safe to dehydrate into client HTML. The
 * dashboard root loader ships this on every route to every role; the full
 * Settings (carrying `databaseUrl`, the MCP `apiKey`, and provider API keys)
 * is fetched only by the authenticated settings page. A whitelist, not a
 * blocklist: a credential added to Settings later cannot leak here unless
 * someone explicitly adds it. See `toPublicSettings`.
 */
export const PublicSettingsSchema = z.object({
  mcpPort: z.number().int().positive(),
  inference: z.object({
    provider: InferenceProviderSchema,
    embeddingProvider: InferenceProviderSchema.optional(),
    completionProvider: InferenceProviderSchema.optional(),
  }),
});

export type PublicSettings = z.infer<typeof PublicSettingsSchema>;

export const toPublicSettings = (settings: Settings): PublicSettings => ({
  mcpPort: settings.mcpPort,
  inference: {
    provider: settings.inference.provider,
    embeddingProvider: settings.inference.embeddingProvider,
    completionProvider: settings.inference.completionProvider,
  },
});

/** Resolved Ollama base URL matching `OllamaProvider` (`inference.ollama.host ?? ollamaHost`). */
export type BrowserBackend = "belt" | "cdp";

/** Explicit choice wins; else a configured sidecar keeps today's installs on `cdp`. */
export const resolveBrowserBackend = (
  config: Pick<Settings["browser"], "backend" | "cdpEndpoint">,
): BrowserBackend =>
  config.backend ?? (config.cdpEndpoint === undefined ? "belt" : "cdp");

export const resolveOllamaHost = (settings: Settings): string =>
  settings.inference.ollama?.host ?? settings.ollamaHost;

/** True when either embedding or completion inference routes to Ollama. */
/** True when embeddings or completions route to `target`. */
export const usesProvider = (
  settings: Settings,
  target: InferenceProviderType,
): boolean => {
  const { provider, embeddingProvider, completionProvider } =
    settings.inference;
  return [embeddingProvider ?? provider, completionProvider ?? provider].some(
    (p) => p === target,
  );
};

export const usesOllama = (settings: Settings): boolean =>
  usesProvider(settings, "ollama");

/** Partial settings overrides from env vars; inference can be built incrementally. */
/**
 * `web` overrides go one level deeper than the rest: `search` is a nested
 * block with its own defaults, so env may legitimately set only part of it.
 */
export type WebOverrides = Partial<Omit<Settings["web"], "search">> & {
  search?: Partial<Settings["web"]["search"]>;
};

export type EnvOverrides = Partial<
  Omit<Settings, "inference" | "web" | "browser">
> & {
  inference?: Partial<Settings["inference"]>;
  web?: WebOverrides;
  browser?: Partial<Settings["browser"]>;
};
