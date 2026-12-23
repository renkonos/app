import type { LogLevel } from "../settings/settings";

export type CoreEnv = {
  RENKONOS_HOME?: string;
  RENKONOS_OLLAMA_HOST?: string;
  DATABASE_URL?: string;
  RENKONOS_DEFAULT_WORKSPACE_ID?: string;
  RENKONOS_PORT?: number;
  RENKONOS_API_KEY?: string;
  RENKONOS_ALLOW_UNAUTH?: string;
  RENKONOS_LOG_LEVEL?: LogLevel;
  RENKONOS_INFERENCE_PROVIDER?: string;
  RENKONOS_EMBEDDING_PROVIDER?: string;
  RENKONOS_COMPLETION_PROVIDER?: string;
  RENKONOS_EXTRACTION_PROVIDER?: string;
  RENKONOS_OPENROUTER_API_KEY?: string;
  RENKONOS_OPENAI_BASE_URL?: string;
  RENKONOS_OPENAI_API_KEY?: string;
  RENKONOS_OPENAI_EMBEDDING_MODEL?: string;
  RENKONOS_OPENAI_COMPLETION_MODEL?: string;
  /**
   * Allow web ingestion fetches to resolve to private / loopback IP
   * addresses. Off by default (SSRF guard); set to "1" only for local
   * dev where you actively want to crawl localhost or LAN hosts.
   */
  RENKONOS_ALLOW_PRIVATE_FETCH?: string;
  /**
   * Base URL of the `apps/web-extractor` HTTP sidecar. When set together
   * with `RENKONOS_WEB_EXTRACTOR_TOKEN`, the IngestionService delegates
   * Readability / Turndown work to the sidecar instead of running it
   * in-process. Worker process opts in; dashboard process leaves unset.
   */
  RENKONOS_WEB_EXTRACTOR_URL?: string;
  RENKONOS_WEB_EXTRACTOR_TOKEN?: string;
  /**
   * Web search backend for the `web_search` tool and the browser sandbox's
   * `search.web(...)`. Left unset, the provider is inferred from whichever
   * credential is present (Brave key → Tavily key → SearXNG url); with none of
   * them the tool reports that search is unconfigured instead of failing
   * mid-answer. `_MAX_RESULTS` caps what any one query may ask for.
   */
  RENKONOS_SEARCH_PROVIDER?: string;
  RENKONOS_BRAVE_API_KEY?: string;
  RENKONOS_TAVILY_API_KEY?: string;
  RENKONOS_SEARXNG_URL?: string;
  RENKONOS_SEARCH_MAX_RESULTS?: number;
  /**
   * Headless-browser driver behind the `browser_run` tool. `_BACKEND` is
   * `belt` (a `belt webdriver` process per session; `_BELT_PATH` overrides
   * the executable) or `cdp` (the sidecar below). `_HEADED=1` shows the window
   * while debugging; `_EXECUTABLE` is the Chromium binary belt launches.
   */
  RENKONOS_BROWSER_BACKEND?: string;
  RENKONOS_BROWSER_BELT_PATH?: string;
  RENKONOS_BROWSER_HEADED?: string;
  RENKONOS_BROWSER_EXECUTABLE?: string;
  /**
   * CDP endpoint + token of the `browser` sidecar (browserless). Set → the
   * driver connects there rather than launching Chromium in-process: the app
   * image ships no browser, and the renderer stays sandboxed in its own
   * container instead of running unsandboxed as root beside the DB credentials.
   */
  RENKONOS_BROWSER_CDP_ENDPOINT?: string;
  RENKONOS_BROWSER_CDP_TOKEN?: string;
  RENKONOS_BROWSER_MAX_SESSIONS?: number;
  RENKONOS_BROWSER_IDLE_TIMEOUT_MS?: number;
  /**
   * Base URL + token of a TEI-compatible `/rerank` sidecar (e.g. Hugging
   * Face text-embeddings-inference serving `bge-reranker-base`). When both
   * are set, SearchService reranks the hybrid top candidates through it.
   * `RENKONOS_RERANKER_MODEL` optionally pins the served model id.
   */
  RENKONOS_RERANKER_URL?: string;
  RENKONOS_RERANKER_TOKEN?: string;
  RENKONOS_RERANKER_MODEL?: string;
  /**
   * Base URL + token of the optional GLiNER+GLiREL extraction sidecar
   * (`services/extraction-sidecar`). When both are set, the ingestion worker
   * runs zero-shot entity/relation extraction through it and falls back to the
   * LLM for low-confidence spans; unset → extraction uses the LLM path
   * unchanged. `_MODEL` optionally pins the served model; `_THRESHOLD`
   * overrides the confidence floor below which spans fall through to the LLM.
   */
  RENKONOS_EXTRACTION_SIDECAR_URL?: string;
  RENKONOS_EXTRACTION_SIDECAR_TOKEN?: string;
  RENKONOS_EXTRACTION_SIDECAR_MODEL?: string;
  RENKONOS_EXTRACTION_SIDECAR_THRESHOLD?: number;
  /**
   * Base URL + token of the optional Splink entity-resolution sidecar
   * (`services/resolution-sidecar`). When both are set, `suggestMerges` adds
   * Splink's Fellegi-Sunter candidate pairs to the existing heuristic +
   * embedding merge suggestions; unset → merge suggestions are unchanged.
   * `_THRESHOLD` overrides the match-probability floor below which Splink pairs
   * are dropped.
   */
  RENKONOS_SPLINK_URL?: string;
  RENKONOS_SPLINK_TOKEN?: string;
  RENKONOS_SPLINK_THRESHOLD?: number;
  /**
   * Base URL + token of the optional pocket-tts voice sidecar
   * (`services/tts-sidecar`). When both are set, the dashboard chat can speak
   * streamed assistant replies aloud; unset → no voice controls render.
   * `_VOICE` optionally pins the default voice name.
   */
  RENKONOS_TTS_SIDECAR_URL?: string;
  RENKONOS_TTS_SIDECAR_TOKEN?: string;
  RENKONOS_TTS_SIDECAR_VOICE?: string;
  /**
   * Base URL + token of the optional whisper.cpp dictation sidecar
   * (`services/stt-sidecar`). When both are set, the chat composer shows a mic
   * button for push-to-talk; unset → no mic button.
   */
  RENKONOS_STT_SIDECAR_URL?: string;
  RENKONOS_STT_SIDECAR_TOKEN?: string;
  /**
   * Override the completion model used for graph extraction (entity /
   * relation discovery) in the ingestion pipeline. Falls back to the
   * provider's default `completionModel` when unset. Lets the worker
   * run a smaller / faster model (e.g. `qwen3.5:4b`) for extraction
   * while the dashboard chat agent keeps its own larger model.
   */
  RENKONOS_EXTRACTION_MODEL?: string;
  /**
   * Bounded fanout of in-flight per-chunk extraction LLM calls inside a
   * single ingestion job. Default 4. Each chunk extraction is one chat
   * call; on a single local GPU, sub-linear gains beyond ~4 due to
   * shared compute. On cloud providers, scales further (~linearly up
   * to provider limits).
   */
  RENKONOS_EXTRACTION_CONCURRENCY?: number;
  /**
   * Chunks per `embedBatch` POST during the embedding phase. Default 32.
   * Higher batches amortize per-request overhead; lower it if a provider
   * rejects large payloads or times out on big batches.
   */
  RENKONOS_EMBEDDING_BATCH_SIZE?: number;
  /**
   * Per-request timeout (ms) for provider HTTP calls. Raise it when a slow but
   * valid provider (e.g. a large model via OpenRouter) otherwise aborts and
   * drops entities. Falls back to DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS.
   */
  RENKONOS_PROVIDER_REQUEST_TIMEOUT_MS?: number;
  MCP_BIND_HOST?: string;
  MCP_ALLOWED_ORIGINS?: string;
  /**
   * Comma-separated `Host` header allowlist for the MCP HTTP endpoint. When
   * unset, Host validation is enforced only for a loopback bind (where DNS
   * rebinding is reachable); a non-loopback bind is deployment-specific and
   * must opt in explicitly.
   */
  MCP_ALLOWED_HOSTS?: string;
  /**
   * Per-caller request budget for the MCP endpoint, in requests per minute.
   * `0` disables the limiter. Defaults to 120.
   */
  MCP_RATE_LIMIT_RPM?: number;
};

const int = (v: string | undefined): number | undefined =>
  v ? parseInt(v, 10) : undefined;
const num = (v: string | undefined): number | undefined =>
  v ? Number.parseFloat(v) : undefined;

/**
 * "" means unset, not a value. Compose passes an unset variable through as an
 * empty string (`FOO: ${FOO:-}`), and every var typed as a closed set here
 * reaches a Zod enum: `""` is not a member, so the settings load fails and the
 * process exits on boot rather than treating the setting as absent. `int`/`num`
 * already collapse "" via the same truthiness check; string reads that feed an
 * enum need it explicitly.
 */
const str = (v: string | undefined): string | undefined => (v ? v : undefined);

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: getEnv maps flat environment object
export function getEnv(): CoreEnv {
  const e = process.env;
  return {
    RENKONOS_HOME: e.RENKONOS_HOME ?? e.RENKONOS_HOME,
    RENKONOS_OLLAMA_HOST: e.RENKONOS_OLLAMA_HOST ?? e.RENKONOS_OLLAMA_HOST,
    DATABASE_URL: e.DATABASE_URL,
    RENKONOS_DEFAULT_WORKSPACE_ID:
      e.RENKONOS_DEFAULT_WORKSPACE_ID ?? e.RENKONOS_DEFAULT_WORKSPACE_ID,
    RENKONOS_PORT: int(e.RENKONOS_PORT ?? e.RENKONOS_PORT),
    RENKONOS_API_KEY: e.RENKONOS_API_KEY ?? e.RENKONOS_API_KEY,
    RENKONOS_ALLOW_UNAUTH: e.RENKONOS_ALLOW_UNAUTH ?? e.RENKONOS_ALLOW_UNAUTH,
    RENKONOS_LOG_LEVEL: str(
      e.RENKONOS_LOG_LEVEL,
    ) as CoreEnv["RENKONOS_LOG_LEVEL"],
    RENKONOS_INFERENCE_PROVIDER: str(e.RENKONOS_INFERENCE_PROVIDER),
    RENKONOS_EMBEDDING_PROVIDER: str(e.RENKONOS_EMBEDDING_PROVIDER),
    RENKONOS_COMPLETION_PROVIDER: str(e.RENKONOS_COMPLETION_PROVIDER),
    RENKONOS_EXTRACTION_PROVIDER: str(e.RENKONOS_EXTRACTION_PROVIDER),
    RENKONOS_OPENROUTER_API_KEY:
      e.RENKONOS_OPENROUTER_API_KEY ?? e.RENKONOS_OPENROUTER_API_KEY,
    RENKONOS_OPENAI_BASE_URL:
      e.RENKONOS_OPENAI_BASE_URL ?? e.RENKONOS_OPENAI_BASE_URL,
    RENKONOS_OPENAI_API_KEY:
      e.RENKONOS_OPENAI_API_KEY ?? e.RENKONOS_OPENAI_API_KEY,
    RENKONOS_OPENAI_EMBEDDING_MODEL:
      e.RENKONOS_OPENAI_EMBEDDING_MODEL ?? e.RENKONOS_OPENAI_EMBEDDING_MODEL,
    RENKONOS_OPENAI_COMPLETION_MODEL:
      e.RENKONOS_OPENAI_COMPLETION_MODEL ?? e.RENKONOS_OPENAI_COMPLETION_MODEL,
    RENKONOS_ALLOW_PRIVATE_FETCH:
      e.RENKONOS_ALLOW_PRIVATE_FETCH ?? e.RENKONOS_ALLOW_PRIVATE_FETCH,
    RENKONOS_WEB_EXTRACTOR_URL:
      e.RENKONOS_WEB_EXTRACTOR_URL ?? e.RENKONOS_WEB_EXTRACTOR_URL,
    RENKONOS_WEB_EXTRACTOR_TOKEN:
      e.RENKONOS_WEB_EXTRACTOR_TOKEN ?? e.RENKONOS_WEB_EXTRACTOR_TOKEN,
    RENKONOS_SEARCH_PROVIDER: str(e.RENKONOS_SEARCH_PROVIDER),
    RENKONOS_BRAVE_API_KEY: str(e.RENKONOS_BRAVE_API_KEY),
    RENKONOS_TAVILY_API_KEY: str(e.RENKONOS_TAVILY_API_KEY),
    RENKONOS_SEARXNG_URL: str(e.RENKONOS_SEARXNG_URL),
    RENKONOS_SEARCH_MAX_RESULTS: int(e.RENKONOS_SEARCH_MAX_RESULTS),
    RENKONOS_BROWSER_BACKEND: str(e.RENKONOS_BROWSER_BACKEND),
    RENKONOS_BROWSER_BELT_PATH: str(e.RENKONOS_BROWSER_BELT_PATH),
    RENKONOS_BROWSER_HEADED: e.RENKONOS_BROWSER_HEADED,
    RENKONOS_BROWSER_EXECUTABLE: e.RENKONOS_BROWSER_EXECUTABLE,
    RENKONOS_BROWSER_CDP_ENDPOINT: str(e.RENKONOS_BROWSER_CDP_ENDPOINT),
    RENKONOS_BROWSER_CDP_TOKEN: str(e.RENKONOS_BROWSER_CDP_TOKEN),
    RENKONOS_BROWSER_MAX_SESSIONS: int(e.RENKONOS_BROWSER_MAX_SESSIONS),
    RENKONOS_BROWSER_IDLE_TIMEOUT_MS: int(e.RENKONOS_BROWSER_IDLE_TIMEOUT_MS),
    RENKONOS_RERANKER_URL: e.RENKONOS_RERANKER_URL ?? e.RENKONOS_RERANKER_URL,
    RENKONOS_RERANKER_TOKEN:
      e.RENKONOS_RERANKER_TOKEN ?? e.RENKONOS_RERANKER_TOKEN,
    RENKONOS_RERANKER_MODEL:
      e.RENKONOS_RERANKER_MODEL ?? e.RENKONOS_RERANKER_MODEL,
    RENKONOS_EXTRACTION_SIDECAR_URL:
      e.RENKONOS_EXTRACTION_SIDECAR_URL ?? e.RENKONOS_EXTRACTION_SIDECAR_URL,
    RENKONOS_EXTRACTION_SIDECAR_TOKEN:
      e.RENKONOS_EXTRACTION_SIDECAR_TOKEN ??
      e.RENKONOS_EXTRACTION_SIDECAR_TOKEN,
    RENKONOS_EXTRACTION_SIDECAR_MODEL:
      e.RENKONOS_EXTRACTION_SIDECAR_MODEL ??
      e.RENKONOS_EXTRACTION_SIDECAR_MODEL,
    RENKONOS_EXTRACTION_SIDECAR_THRESHOLD: num(
      e.RENKONOS_EXTRACTION_SIDECAR_THRESHOLD ??
        e.RENKONOS_EXTRACTION_SIDECAR_THRESHOLD,
    ),
    RENKONOS_SPLINK_URL: e.RENKONOS_SPLINK_URL ?? e.RENKONOS_SPLINK_URL,
    RENKONOS_SPLINK_TOKEN: e.RENKONOS_SPLINK_TOKEN ?? e.RENKONOS_SPLINK_TOKEN,
    RENKONOS_SPLINK_THRESHOLD: num(
      e.RENKONOS_SPLINK_THRESHOLD ?? e.RENKONOS_SPLINK_THRESHOLD,
    ),
    RENKONOS_TTS_SIDECAR_URL:
      e.RENKONOS_TTS_SIDECAR_URL ?? e.RENKONOS_TTS_SIDECAR_URL,
    RENKONOS_TTS_SIDECAR_TOKEN:
      e.RENKONOS_TTS_SIDECAR_TOKEN ?? e.RENKONOS_TTS_SIDECAR_TOKEN,
    RENKONOS_TTS_SIDECAR_VOICE:
      e.RENKONOS_TTS_SIDECAR_VOICE ?? e.RENKONOS_TTS_SIDECAR_VOICE,
    RENKONOS_STT_SIDECAR_URL:
      e.RENKONOS_STT_SIDECAR_URL ?? e.RENKONOS_STT_SIDECAR_URL,
    RENKONOS_STT_SIDECAR_TOKEN:
      e.RENKONOS_STT_SIDECAR_TOKEN ?? e.RENKONOS_STT_SIDECAR_TOKEN,
    RENKONOS_EXTRACTION_MODEL:
      e.RENKONOS_EXTRACTION_MODEL ?? e.RENKONOS_EXTRACTION_MODEL,
    RENKONOS_EXTRACTION_CONCURRENCY: int(
      e.RENKONOS_EXTRACTION_CONCURRENCY ?? e.RENKONOS_EXTRACTION_CONCURRENCY,
    ),
    RENKONOS_EMBEDDING_BATCH_SIZE: int(
      e.RENKONOS_EMBEDDING_BATCH_SIZE ?? e.RENKONOS_EMBEDDING_BATCH_SIZE,
    ),
    RENKONOS_PROVIDER_REQUEST_TIMEOUT_MS: int(
      e.RENKONOS_PROVIDER_REQUEST_TIMEOUT_MS ??
        e.RENKONOS_PROVIDER_REQUEST_TIMEOUT_MS,
    ),
    MCP_BIND_HOST: e.MCP_BIND_HOST,
    MCP_ALLOWED_ORIGINS: e.MCP_ALLOWED_ORIGINS,
    MCP_ALLOWED_HOSTS: e.MCP_ALLOWED_HOSTS,
    MCP_RATE_LIMIT_RPM: int(e.MCP_RATE_LIMIT_RPM),
  };
}
