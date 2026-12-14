import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { errAsync, okAsync, type ResultAsync } from "@onrails/result";
import { getEnv } from "../lib/env";
import { tryAsync, trySync } from "../lib/result-async";
import { InferenceProviderSchema } from "../llm/inference-provider";
import {
  type EnvOverrides,
  type InferenceProviderType,
  type Settings,
  SettingsSchema,
  type WebOverrides,
} from "./settings";

type CoreEnv = ReturnType<typeof getEnv>;

export class SettingsLoader {
  readonly #configDir: string;
  readonly #configPath: string;
  #configReady = false;

  constructor(customPath?: string) {
    const homeDir = getEnv().RENKONOS_HOME ?? join(homedir(), ".renkonos");
    this.#configDir = customPath ? join(customPath, "..") : homeDir;
    this.#configPath = customPath || join(this.#configDir, "settings.json");
  }

  /**
   * Loads settings from file and environment variables.
   * Precedence: Env Vars > Config File > Defaults
   */
  load(): ResultAsync<Settings, Error> {
    return this.#ensureConfigDirAndDefault()
      .andThen(() => this.#readFileSafely())
      .map((fileSettings) => mergeWithEnv(fileSettings, envOverrides(getEnv())))
      .andThen((merged) => tryAsync(SettingsSchema.parseAsync(merged)));
  }

  /**
   * Persists settings to the config file.
   */
  save(settings: Settings): ResultAsync<void, Error> {
    return tryAsync(SettingsSchema.parseAsync(settings))
      .andThen(() => this.#ensureConfigDirAndDefault())
      .andThen(() =>
        tryAsync(
          writeFile(
            this.#configPath,
            JSON.stringify(settings, null, 2),
            "utf-8",
          ),
        ),
      );
  }

  #ensureConfigDirAndDefault(): ResultAsync<void, Error> {
    return this.#configReady
      ? okAsync(undefined)
      : this.#createConfigDirAndDefault().map(() => {
          this.#configReady = true;
          return undefined;
        });
  }

  #createConfigDirAndDefault(): ResultAsync<void, Error> {
    return tryAsync(
      mkdir(this.#configDir, { recursive: true }).then(() => undefined),
    ).andThen(() =>
      tryAsync(stat(this.#configPath))
        .map<void>(() => undefined)
        .recover((error) =>
          isErrnoWithCode(error, "ENOENT")
            ? tryAsync(
                writeFile(
                  this.#configPath,
                  JSON.stringify(SettingsSchema.parse({}), null, 2),
                ),
              )
            : errAsync(error),
        ),
    );
  }

  #readFileSafely(): ResultAsync<Record<string, unknown>, Error> {
    return tryAsync(readFile(this.#configPath, "utf-8"))
      .andThen((content) => trySync(() => parseJsonObject(content)))
      .recover((error) =>
        isErrnoWithCode(error, "ENOENT") || error instanceof SyntaxError
          ? okAsync<Record<string, unknown>, Error>({})
          : errAsync<Record<string, unknown>, Error>(error),
      );
  }
}

// --- Env overrides (pure) ---
//
// Each builder returns only the keys its env vars actually set, so merging
// with conditional spreads never clobbers file settings with `undefined`.

const orEmpty = <T extends object>(value: T | undefined): T | object =>
  value ?? {};

const nonEmpty = <T extends object>(value: T): T | undefined =>
  Object.keys(value).length > 0 ? value : undefined;

const resolveProvider = (
  value: string | undefined,
): InferenceProviderType | undefined => {
  const parsed = InferenceProviderSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

function envOverrides(env: CoreEnv): EnvOverrides {
  const inference = envInferenceOverrides(env);
  const web = envWebOverrides(env);
  const reranker = envRerankerOverrides(env);
  const resolution = envSplinkOverrides(env);
  const voice = envVoiceOverrides(env);
  const browser = envBrowserOverrides(env);
  return {
    ...(env.RENKONOS_OLLAMA_HOST
      ? { ollamaHost: env.RENKONOS_OLLAMA_HOST }
      : {}),
    ...(env.DATABASE_URL ? { databaseUrl: env.DATABASE_URL } : {}),
    ...(env.RENKONOS_DEFAULT_WORKSPACE_ID
      ? { defaultWorkspaceId: env.RENKONOS_DEFAULT_WORKSPACE_ID }
      : {}),
    ...(env.RENKONOS_PORT !== undefined ? { mcpPort: env.RENKONOS_PORT } : {}),
    ...(env.RENKONOS_API_KEY ? { apiKey: env.RENKONOS_API_KEY } : {}),
    ...(env.RENKONOS_LOG_LEVEL ? { logLevel: env.RENKONOS_LOG_LEVEL } : {}),
    ...(inference ? { inference } : {}),
    ...(web ? { web } : {}),
    ...(reranker ? { reranker } : {}),
    ...(resolution ? { resolution } : {}),
    ...(voice ? { voice } : {}),
    ...(browser ? { browser } : {}),
  };
}

/**
 * Voice sidecars from env: TTS (pocket-tts) and STT (whisper.cpp), each gated
 * on its URL+token both being present (same rule as the other sidecars). The
 * `voice` block is emitted only when at least one arm is configured.
 */
function envVoiceOverrides(env: CoreEnv): Settings["voice"] | undefined {
  const tts =
    env.RENKONOS_TTS_SIDECAR_URL && env.RENKONOS_TTS_SIDECAR_TOKEN
      ? {
          sidecar: {
            url: env.RENKONOS_TTS_SIDECAR_URL,
            token: env.RENKONOS_TTS_SIDECAR_TOKEN,
            ...(env.RENKONOS_TTS_SIDECAR_VOICE
              ? { voice: env.RENKONOS_TTS_SIDECAR_VOICE }
              : {}),
          },
        }
      : undefined;
  const stt =
    env.RENKONOS_STT_SIDECAR_URL && env.RENKONOS_STT_SIDECAR_TOKEN
      ? {
          sidecar: {
            url: env.RENKONOS_STT_SIDECAR_URL,
            token: env.RENKONOS_STT_SIDECAR_TOKEN,
          },
        }
      : undefined;
  if (!tts && !stt) return undefined;
  return {
    ...(tts ? { tts } : {}),
    ...(stt ? { stt } : {}),
  };
}

/**
 * Reranker sidecar from env: both URL and token must be present (token is
 * required, like the web-extractor sidecar). Model is an optional pin.
 */
function envRerankerOverrides(env: CoreEnv): Settings["reranker"] | undefined {
  if (!env.RENKONOS_RERANKER_URL || !env.RENKONOS_RERANKER_TOKEN) {
    return undefined;
  }
  return {
    url: env.RENKONOS_RERANKER_URL,
    token: env.RENKONOS_RERANKER_TOKEN,
    // Matches TEI's default max_client_batch_size (32) — see settings.ts.
    topN: 32,
    ...(env.RENKONOS_RERANKER_MODEL
      ? { model: env.RENKONOS_RERANKER_MODEL }
      : {}),
  };
}

/**
 * Splink entity-resolution sidecar from env: both URL and token must be present
 * (same gate as the reranker). `threshold` is always emitted to satisfy the
 * required output type — it defaults to 0.7 when unset, mirroring the
 * reranker's explicit `topN`.
 */
function envSplinkOverrides(env: CoreEnv): Settings["resolution"] | undefined {
  return !env.RENKONOS_SPLINK_URL || !env.RENKONOS_SPLINK_TOKEN
    ? undefined
    : {
        sidecar: {
          url: env.RENKONOS_SPLINK_URL,
          token: env.RENKONOS_SPLINK_TOKEN,
          threshold: env.RENKONOS_SPLINK_THRESHOLD ?? 0.7,
        },
      };
}

function envInferenceOverrides(
  env: CoreEnv,
): EnvOverrides["inference"] | undefined {
  const provider = resolveProvider(env.RENKONOS_INFERENCE_PROVIDER);
  const embeddingProvider = resolveProvider(env.RENKONOS_EMBEDDING_PROVIDER);
  const completionProvider = resolveProvider(env.RENKONOS_COMPLETION_PROVIDER);
  const openaiCompatible = envOpenAiCompatibleOverrides(env);
  const extraction = envExtractionOverrides(env);
  const embedding = envEmbeddingOverrides(env);
  return nonEmpty({
    ...(provider ? { provider } : {}),
    ...(embeddingProvider ? { embeddingProvider } : {}),
    ...(completionProvider ? { completionProvider } : {}),
    ...(env.RENKONOS_OPENROUTER_API_KEY
      ? { openrouter: { apiKey: env.RENKONOS_OPENROUTER_API_KEY } }
      : {}),
    ...(openaiCompatible ? { openaiCompatible } : {}),
    ...(extraction ? { extraction } : {}),
    ...(embedding ? { embedding } : {}),
    ...(env.RENKONOS_PROVIDER_REQUEST_TIMEOUT_MS !== undefined
      ? { requestTimeoutMs: env.RENKONOS_PROVIDER_REQUEST_TIMEOUT_MS }
      : {}),
  });
}

/** Mirrors `envExtractionOverrides`'s shape for the embedding-phase knob. */
function envEmbeddingOverrides(env: CoreEnv) {
  return nonEmpty({
    ...(env.RENKONOS_EMBEDDING_BATCH_SIZE !== undefined
      ? { batchSize: env.RENKONOS_EMBEDDING_BATCH_SIZE }
      : {}),
  });
}

function envOpenAiCompatibleOverrides(env: CoreEnv) {
  return nonEmpty({
    ...(env.RENKONOS_OPENAI_BASE_URL
      ? { baseUrl: env.RENKONOS_OPENAI_BASE_URL }
      : {}),
    ...(env.RENKONOS_OPENAI_API_KEY
      ? { apiKey: env.RENKONOS_OPENAI_API_KEY }
      : {}),
    ...(env.RENKONOS_OPENAI_EMBEDDING_MODEL
      ? { embeddingModel: env.RENKONOS_OPENAI_EMBEDDING_MODEL }
      : {}),
    ...(env.RENKONOS_OPENAI_COMPLETION_MODEL
      ? { completionModel: env.RENKONOS_OPENAI_COMPLETION_MODEL }
      : {}),
  });
}

function envExtractionOverrides(env: CoreEnv) {
  const provider = resolveProvider(env.RENKONOS_EXTRACTION_PROVIDER);
  const sidecar = envExtractionSidecarOverrides(env);
  return nonEmpty({
    ...(provider ? { provider } : {}),
    ...(env.RENKONOS_EXTRACTION_MODEL
      ? { model: env.RENKONOS_EXTRACTION_MODEL }
      : {}),
    ...(env.RENKONOS_EXTRACTION_CONCURRENCY !== undefined
      ? { concurrency: env.RENKONOS_EXTRACTION_CONCURRENCY }
      : {}),
    ...(sidecar ? { sidecar } : {}),
  });
}

/**
 * Extraction sidecar from env: both URL and token must be present (same gate
 * as the reranker/web-extractor sidecars). Model and threshold are optional
 * pins; when threshold is unset the settings schema default (0.5) applies.
 */
function envExtractionSidecarOverrides(env: CoreEnv) {
  if (
    !env.RENKONOS_EXTRACTION_SIDECAR_URL ||
    !env.RENKONOS_EXTRACTION_SIDECAR_TOKEN
  ) {
    return undefined;
  }
  return {
    url: env.RENKONOS_EXTRACTION_SIDECAR_URL,
    token: env.RENKONOS_EXTRACTION_SIDECAR_TOKEN,
    threshold: env.RENKONOS_EXTRACTION_SIDECAR_THRESHOLD ?? 0.5,
    ...(env.RENKONOS_EXTRACTION_SIDECAR_MODEL
      ? { model: env.RENKONOS_EXTRACTION_SIDECAR_MODEL }
      : {}),
  };
}

function envWebOverrides(env: CoreEnv): EnvOverrides["web"] | undefined {
  const search = envSearchOverrides(env);
  return nonEmpty({
    ...(env.RENKONOS_ALLOW_PRIVATE_FETCH !== undefined
      ? { allowPrivateFetch: env.RENKONOS_ALLOW_PRIVATE_FETCH === "1" }
      : {}),
    ...(env.RENKONOS_WEB_EXTRACTOR_URL && env.RENKONOS_WEB_EXTRACTOR_TOKEN
      ? {
          extractorService: {
            url: env.RENKONOS_WEB_EXTRACTOR_URL,
            token: env.RENKONOS_WEB_EXTRACTOR_TOKEN,
          },
        }
      : {}),
    ...(search ? { search } : {}),
  });
}

/**
 * Search stays unconfigured unless a credential actually exists: a
 * `RENKONOS_SEARCH_PROVIDER=brave` with no key would otherwise present as
 * configured and fail on the first query. An explicit provider still wins over
 * inference, so a machine holding several keys can pin which one is used.
 */
function envSearchOverrides(
  env: CoreEnv,
): Partial<Settings["web"]["search"]> | undefined {
  const credentials = {
    brave: env.RENKONOS_BRAVE_API_KEY,
    tavily: env.RENKONOS_TAVILY_API_KEY,
  };
  const requested = env.RENKONOS_SEARCH_PROVIDER;
  const inferred = credentials.brave
    ? "brave"
    : credentials.tavily
      ? "tavily"
      : env.RENKONOS_SEARXNG_URL
        ? "searxng"
        : undefined;
  const provider = requested ?? inferred;

  if (provider === undefined) {
    return env.RENKONOS_SEARCH_MAX_RESULTS
      ? { maxResults: env.RENKONOS_SEARCH_MAX_RESULTS }
      : undefined;
  }

  const apiKey =
    provider === "brave"
      ? credentials.brave
      : provider === "tavily"
        ? credentials.tavily
        : undefined;

  return {
    provider: provider as Settings["web"]["search"]["provider"],
    ...(apiKey ? { apiKey } : {}),
    ...(env.RENKONOS_SEARXNG_URL ? { baseUrl: env.RENKONOS_SEARXNG_URL } : {}),
    ...(env.RENKONOS_SEARCH_MAX_RESULTS
      ? { maxResults: env.RENKONOS_SEARCH_MAX_RESULTS }
      : {}),
  };
}

function envBrowserOverrides(
  env: CoreEnv,
): Partial<Settings["browser"]> | undefined {
  return nonEmpty({
    ...(env.RENKONOS_BROWSER_HEADED !== undefined
      ? { headless: env.RENKONOS_BROWSER_HEADED !== "1" }
      : {}),
    // Cast, not filtered: SettingsSchema rejects a typo at boot.
    ...(env.RENKONOS_BROWSER_BACKEND
      ? {
          backend:
            env.RENKONOS_BROWSER_BACKEND as Settings["browser"]["backend"],
        }
      : {}),
    ...(env.RENKONOS_BROWSER_BELT_PATH
      ? { beltPath: env.RENKONOS_BROWSER_BELT_PATH }
      : {}),
    ...(env.RENKONOS_BROWSER_EXECUTABLE
      ? { executablePath: env.RENKONOS_BROWSER_EXECUTABLE }
      : {}),
    ...(env.RENKONOS_BROWSER_CDP_ENDPOINT
      ? { cdpEndpoint: env.RENKONOS_BROWSER_CDP_ENDPOINT }
      : {}),
    ...(env.RENKONOS_BROWSER_CDP_TOKEN
      ? { cdpToken: env.RENKONOS_BROWSER_CDP_TOKEN }
      : {}),
    ...(env.RENKONOS_BROWSER_MAX_SESSIONS
      ? { maxSessions: env.RENKONOS_BROWSER_MAX_SESSIONS }
      : {}),
    ...(env.RENKONOS_BROWSER_IDLE_TIMEOUT_MS
      ? { idleTimeoutMs: env.RENKONOS_BROWSER_IDLE_TIMEOUT_MS }
      : {}),
  });
}

// --- File/env merge (pure) ---

function mergeWithEnv(
  fileSettings: Record<string, unknown>,
  envSettings: EnvOverrides,
): Record<string, unknown> {
  return {
    ...fileSettings,
    ...envSettings,
    inference: mergeInference(fileSettings, envSettings),
    web: mergeWeb(fileSettings, envSettings),
    browser: {
      ...asObject<Settings["browser"]>(fileSettings.browser),
      ...orEmpty(envSettings.browser),
    },
  };
}

function mergeInference(
  fileSettings: Record<string, unknown>,
  envSettings: EnvOverrides,
): Partial<Settings["inference"]> {
  const fileInference = asObject<Settings["inference"]>(fileSettings.inference);
  const envInference = envSettings.inference ?? {};
  return {
    ...fileInference,
    ...envInference,
    ollama: {
      ...orEmpty(fileInference.ollama),
      ...orEmpty(envInference.ollama),
    },
    openrouter: {
      ...orEmpty(fileInference.openrouter),
      ...orEmpty(envInference.openrouter),
    },
    openaiCompatible: {
      ...orEmpty(fileInference.openaiCompatible),
      ...orEmpty(envInference.openaiCompatible),
    },
    extraction: {
      ...orEmpty(fileInference.extraction),
      ...orEmpty(envInference.extraction),
    },
  };
}

function mergeWeb(
  fileSettings: Record<string, unknown>,
  envSettings: EnvOverrides,
): WebOverrides {
  const fileWeb = asObject<Settings["web"]>(fileSettings.web);
  const envWeb = envSettings.web ?? {};
  return {
    ...fileWeb,
    ...envWeb,
    extractorService:
      envWeb.extractorService !== undefined
        ? envWeb.extractorService
        : fileWeb.extractorService,
    // Merged field-wise so a file-configured SearXNG url survives an env that
    // only sets `maxResults`, and an env key overrides a stale file key.
    search: {
      ...orEmpty(fileWeb.search),
      ...orEmpty(envWeb.search),
    },
  };
}

function asObject<T>(value: unknown): Partial<T> {
  return !value || typeof value !== "object" ? {} : (value as Partial<T>);
}

const isErrnoWithCode = (error: unknown, code: string): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as ErrorWithCode).code === code;
type ErrorWithCode = { code?: unknown };

function parseJsonObject(content: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(content);
  return !parsed || typeof parsed !== "object" || Array.isArray(parsed)
    ? {}
    : (parsed as Record<string, unknown>);
}
