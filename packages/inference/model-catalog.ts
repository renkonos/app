import { V } from "@authaz/vorpal-ts/fn";
import { errAsync, isErr, okAsync, pipe, ResultAsync } from "@onrails/result";
import {
  createHttpClient,
  type LlmModel,
  type LlmModelUpsertInput,
  type LlmProvider,
  logger,
  mapWithConcurrency,
  type Settings,
  toError,
} from "@renkonos/core";
import { z } from "zod";
import { parseWith } from "./wire";

/**
 * Repo-shaped surface the discovery passes need. Defined here as a
 * structural type instead of importing `@renkonos/storage` so this
 * package keeps its lean dep graph (core only); callers wire in the
 * concrete `LlmModelRepository`.
 */
export type LlmModelUpsertSink = {
  upsert(input: LlmModelUpsertInput): ResultAsync<LlmModel, Error>;
  /**
   * Disable this provider's rows last seen before `seenBefore` (and any never
   * stamped), so models removed upstream stop being selectable. Returns the
   * number of rows disabled.
   */
  disableStale(
    provider: LlmProvider,
    seenBefore: Date,
  ): ResultAsync<number, Error>;
};

/**
 * Disable rows the just-completed pass didn't refresh, but only when the pass
 * actually returned models: a transient empty response (provider up, momentary
 * blank list) must not wipe the whole provider — and disabling the active
 * default would break inference until the next refresh. A genuine removal is
 * still caught on the next non-empty pass, and a model that re-appears is
 * re-enabled by `upsert` (which sets `enabled: true`).
 */
const sweepStale = (
  sink: LlmModelUpsertSink,
  provider: LlmProvider,
  seenAt: Date,
  rows: LlmModel[],
): ResultAsync<LlmModel[], Error> =>
  rows.length === 0
    ? okAsync(rows)
    : sink.disableStale(provider, seenAt).map(() => rows);

type OllamaTagsResponse = {
  models: Array<{
    name: string;
    model?: string;
    details?: {
      family?: string;
      parameter_size?: string;
      quantization_level?: string;
    };
  }>;
};

type OpenRouterModel = {
  id: string;
  name?: string;
  context_length?: number;
  pricing?: Record<string, string>;
  top_provider?: Record<string, unknown>;
  architecture?: {
    modality?: string;
    input_modalities?: string[];
    output_modalities?: string[];
    tokenizer?: string;
  };
  supported_parameters?: string[];
};

type OpenRouterModelsResponse = {
  data: OpenRouterModel[];
};

const OpenAiCompatibleModelsResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
      owned_by: z.string().optional(),
      created: z.number().optional(),
    }),
  ),
});

type OpenRouterRole = "completion" | "embedding" | "both";
type MergeOpenRouterCatalogsParams = {
  completion: OpenRouterModel[];
  embedding: OpenRouterModel[];
};
type OpenRouterCatalogEntry = { model: OpenRouterModel; role: OpenRouterRole };
type RefreshAllCatalogCounts = {
  ollama: number;
  openrouter: number;
  openaiCompatible: number;
};

type NameClassification = {
  role: "completion" | "embedding";
  embeddingDim: number | null;
  toolCalling: boolean;
};

/**
 * Output dims of common embedders, for when Ollama's /api/show does not report
 * one. pgvector is single-dimension, so only models matching EMBEDDING_DIMENSION
 * are actually usable. An embedder in neither place gets `null` (unknown), never
 * a guess: a guessed 1024 made qwen3-embedding:4b (2560) look compatible.
 * Matched by substring against the tag.
 */
const KNOWN_EMBEDDING_DIMS: Record<string, number> = {
  "nomic-embed-text": 768,
  embeddinggemma: 768,
  "bge-m3": 1024,
  "mxbai-embed-large": 1024,
  "snowflake-arctic-embed": 1024,
};

const knownEmbeddingDim = (modelId: string): number | null => {
  const id = modelId.toLowerCase();
  const key = Object.keys(KNOWN_EMBEDDING_DIMS).find((k) => id.includes(k));
  return key ? (KNOWN_EMBEDDING_DIMS[key] ?? null) : null;
};

/**
 * Neither Ollama tags nor /models rows carry role metadata; sniff the id. Most
 * embedders say "embed" in the tag, but some (e.g. bge-m3) don't — those are
 * caught by the known-dims table.
 */
const isEmbeddingModelId = (modelId: string): boolean =>
  modelId.toLowerCase().includes("embed") ||
  knownEmbeddingDim(modelId) !== null;

const classifyOllamaModel = (modelId: string): NameClassification =>
  isEmbeddingModelId(modelId)
    ? {
        role: "embedding",
        embeddingDim: knownEmbeddingDim(modelId),
        toolCalling: false,
      }
    : { role: "completion", embeddingDim: null, toolCalling: true };

// A generic OpenAI-compatible /models listing carries no capability metadata
// (unlike Ollama's /api/show or OpenRouter's supported_parameters), so tool
// support can't be detected — completion models are assumed tool-capable, which
// holds for the common backends (OpenRouter, vLLM, Together). A model that
// can't actually tool-call is correctable via the catalog's toolCalling flag.
const classifyOpenAiCompatibleModel = (modelId: string): NameClassification =>
  isEmbeddingModelId(modelId)
    ? { role: "embedding", embeddingDim: null, toolCalling: false }
    : { role: "completion", embeddingDim: null, toolCalling: true };

function mergeOpenRouterCatalogs(
  params: MergeOpenRouterCatalogsParams,
): OpenRouterCatalogEntry[] {
  // One keyed fold over completion-then-embedding rows: latest model wins
  // (so embedding metadata overrides completion for the same id) and roles
  // combine to "both" when an id appears as both. Replaces a pair of
  // hand-synced maps (byId + roleById) that could drift out of step.
  const tagged: OpenRouterCatalogEntry[] = [
    ...params.completion.map((model) => ({
      model,
      role: "completion" as const,
    })),
    ...params.embedding.map((model) => ({ model, role: "embedding" as const })),
  ];
  return pipe(
    tagged,
    V.aggregateBy(
      (entry: OpenRouterCatalogEntry) => entry.model.id,
      (): OpenRouterCatalogEntry | null => null,
      (acc: OpenRouterCatalogEntry | null, entry): OpenRouterCatalogEntry => ({
        model: entry.model,
        role: acc && acc.role !== entry.role ? "both" : entry.role,
      }),
    ),
    (byId) =>
      [...byId.values()].filter(
        (entry): entry is OpenRouterCatalogEntry => entry !== null,
      ),
  );
}

/**
 * Fetches `/api/tags` and upserts every advertised model into
 * the catalog. Ollama does not expose role metadata at the tag level,
 * so we classify obvious embedding tags by name and treat the rest as
 * completion models. Stamped `lastSeenAt = now` so
 * the staleness sweep can flip vanished tags to `enabled = false` on
 * the next pass without losing user pins.
 */
export function refreshOllamaCatalog(
  host: string,
  sink: LlmModelUpsertSink,
): ResultAsync<LlmModel[], Error> {
  const http = createHttpClient({
    baseUrl: host.replace(/\/$/, ""),
    timeoutMs: 15_000,
    retry: { retries: 1, retryDelayMs: 250 },
  });
  return http.json<OllamaTagsResponse>("/api/tags").andThen((response) => {
    const now = new Date();
    // The tag listing has neither tool support nor the embedding width, so
    // probe /api/show per model (bounded). Older Ollama omits the fields —
    // fall back to the name-based classification.
    return ResultAsync.fromPromise(
      mapWithConcurrency(
        response.models,
        OLLAMA_SHOW_CONCURRENCY,
        async (m) => ({
          model: m,
          ...(await fetchOllamaModelFacts(http, m.name)),
        }),
      ),
      toError,
    ).andThen((probed) => {
      const upserts = probed.map(({ model: m, capabilities, embeddingDim }) => {
        const classification = classifyOllamaModel(m.name);
        const toolCalling = capabilities
          ? capabilities.includes("tools")
          : classification.toolCalling;
        return sink.upsert({
          provider: "ollama",
          modelId: m.name,
          displayName: m.name,
          role: classification.role,
          // Ollama exposes parameter size via `details.parameter_size`
          // (e.g. "7B"); we don't try to derive context length from it
          // because the value depends on the runtime config, not the
          // tag. Leaving null is honest.
          contextLength: null,
          embeddingDim:
            classification.role === "embedding"
              ? (embeddingDim ?? classification.embeddingDim)
              : null,
          toolCalling,
          enabled: true,
          metadata: {
            family: m.details?.family,
            parameterSize: m.details?.parameter_size,
            quantizationLevel: m.details?.quantization_level,
            ...(capabilities ? { capabilities } : {}),
          },
          lastSeenAt: now,
        });
      });
      return ResultAsync.combine(upserts).andThen((rows) =>
        sweepStale(sink, "ollama", now, rows),
      );
    });
  });
}

/** Max concurrent /api/show probes during an Ollama catalog refresh. */
const OLLAMA_SHOW_CONCURRENCY = 4;

type OllamaShowResponse = {
  capabilities?: string[];
  model_info?: Record<string, unknown>;
};

type OllamaModelFacts = {
  capabilities: string[] | null;
  embeddingDim: number | null;
};

const embeddingDimOf = ({
  model_info: info,
}: OllamaShowResponse): number | null => {
  const length = info?.[`${info["general.architecture"]}.embedding_length`];
  return typeof length === "number" ? length : null;
};

/**
 * Reads a model's `capabilities` (e.g. "completion", "tools", "embedding") and
 * embedding width from Ollama's /api/show. A fact is null — so the caller falls
 * back to name-based classification — when the call fails or the field is
 * absent (older Ollama).
 */
async function fetchOllamaModelFacts(
  http: ReturnType<typeof createHttpClient>,
  model: string,
): Promise<OllamaModelFacts> {
  const res = await http.json<OllamaShowResponse>("/api/show", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model }),
  });
  if (isErr(res)) return { capabilities: null, embeddingDim: null };
  return {
    capabilities: Array.isArray(res.value.capabilities)
      ? res.value.capabilities
      : null,
    embeddingDim: embeddingDimOf(res.value),
  };
}

/**
 * Fetches `https://openrouter.ai/api/v1/models` and upserts each row
 * into the catalog. Role is inferred from the modality fields:
 * embedding-capable models advertise `architecture.output_modalities`
 * containing `embedding`; everything else lands as `completion`.
 *
 * `toolCalling` is derived from `supported_parameters.includes("tools")`
 * — OpenRouter's canonical signal that the model can be invoked with
 * function-calling.
 */
export function refreshOpenRouterCatalog(
  apiKey: string,
  sink: LlmModelUpsertSink,
): ResultAsync<LlmModel[], Error> {
  if (!apiKey) {
    return errAsync(
      new Error(
        "OpenRouter discovery requires an API key (settings.inference.openrouter.apiKey)",
      ),
    );
  }

  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "HTTP-Referer": "https://renkonos.ai",
    "X-Title": "RenkonOS",
  };
  const http = createHttpClient({
    baseUrl: "https://openrouter.ai",
    headers,
    timeoutMs: 20_000,
    retry: { retries: 1, retryDelayMs: 300 },
  });

  return ResultAsync.combineTupleParallel([
    http.json<OpenRouterModelsResponse>("/api/v1/models"),
    http.json<OpenRouterModelsResponse>("/api/v1/embeddings/models"),
  ] as const).andThen(([completionResponse, embeddingResponse]) => {
    const now = new Date();
    const merged = mergeOpenRouterCatalogs({
      completion: completionResponse.data,
      embedding: embeddingResponse.data,
    });
    const upserts = merged.map(({ model: m, role }) => {
      const supports = m.supported_parameters ?? [];
      const toolCalling = supports.includes("tools");
      return sink.upsert({
        provider: "openrouter",
        modelId: m.id,
        displayName: m.name ?? m.id,
        role,
        contextLength: m.context_length ?? null,
        embeddingDim: null,
        toolCalling,
        enabled: true,
        metadata: {
          architecture: m.architecture,
          supportedParameters: m.supported_parameters,
          pricing: m.pricing,
          topProvider: m.top_provider,
          modality: m.architecture?.modality,
        },
        lastSeenAt: now,
      });
    });

    return ResultAsync.combine(upserts).andThen((rows) =>
      sweepStale(sink, "openrouter", now, rows),
    );
  });
}

export function refreshOpenAiCompatibleCatalog(
  baseUrl: string,
  apiKey: string | undefined,
  sink: LlmModelUpsertSink,
): ResultAsync<LlmModel[], Error> {
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined;
  const http = createHttpClient({
    baseUrl: baseUrl.replace(/\/$/, ""),
    headers,
    timeoutMs: 15_000,
    retry: { retries: 1, retryDelayMs: 250 },
  });

  return http
    .json<unknown>("/models")
    .andThen(parseWith(OpenAiCompatibleModelsResponseSchema))
    .andThen((response) => {
      const now = new Date();
      const upserts = response.data.map((model) => {
        const classification = classifyOpenAiCompatibleModel(model.id);
        return sink.upsert({
          provider: "openai-compatible",
          modelId: model.id,
          displayName: model.id,
          role: classification.role,
          contextLength: null,
          embeddingDim: classification.embeddingDim,
          toolCalling: classification.toolCalling,
          enabled: true,
          metadata: {
            ownedBy: model.owned_by,
            created: model.created,
          },
          lastSeenAt: now,
        });
      });
      return ResultAsync.combine(upserts).andThen((rows) =>
        sweepStale(sink, "openai-compatible", now, rows),
      );
    });
}

/**
 * Convenience wrapper: refreshes the catalog for every provider whose
 * settings.json block is configured (Ollama always; OpenRouter only
 * when an API key is set). Errors per provider are logged and swallowed
 * — a missing local Ollama shouldn't break a refresh that mainly
 * cared about updating OpenRouter.
 */
/** Count rows on success; on failure log + recover to 0 so one provider's outage can't fail the whole refresh. */
const countPass = (
  label: string,
  context: Record<string, unknown>,
  pass: ResultAsync<LlmModel[], Error> | null,
): ResultAsync<number, Error> =>
  !pass
    ? okAsync(0)
    : pass
        .map((rows) => rows.length)
        .recover((error) => {
          logger.warn(
            { error: error.message, ...context },
            `model-catalog: ${label} discovery skipped`,
          );
          return okAsync(0);
        });

export function refreshAllCatalogs(
  settings: Settings,
  sink: LlmModelUpsertSink,
): ResultAsync<RefreshAllCatalogCounts, Error> {
  const inf = settings.inference;
  const ollamaHost = inf.ollama?.host ?? settings.ollamaHost;
  const openrouterKey = inf.openrouter?.apiKey ?? settings.apiKey ?? "";
  const openaiCompatibleBaseUrl = inf.openaiCompatible?.baseUrl;

  return ResultAsync.combineTupleParallel([
    countPass(
      "Ollama",
      { host: ollamaHost },
      refreshOllamaCatalog(ollamaHost, sink),
    ),
    countPass(
      "OpenRouter",
      {},
      openrouterKey ? refreshOpenRouterCatalog(openrouterKey, sink) : null,
    ),
    countPass(
      "OpenAI-compatible",
      { baseUrl: openaiCompatibleBaseUrl },
      openaiCompatibleBaseUrl
        ? refreshOpenAiCompatibleCatalog(
            openaiCompatibleBaseUrl,
            inf.openaiCompatible?.apiKey,
            sink,
          )
        : null,
    ),
  ] as const).map(([ollama, openrouter, openaiCompatible]) => ({
    ollama,
    openrouter,
    openaiCompatible,
  }));
}
