import {
  err,
  errAsync,
  isErr,
  ok,
  okAsync,
  type Result,
} from "@onrails/result";
import { OpenRouter } from "@openrouter/sdk";

/** Per-call options type, read off the SDK so a deep import is not needed. */
type RequestOptions = NonNullable<Parameters<OpenRouter["chat"]["send"]>[1]>;

import {
  fromResult,
  type ResultAsync,
  type Settings,
  tryAsync,
} from "@renkonos/core";
import { completeViaChat } from "./complete-via-chat";
import { applyEmbeddingPrefix } from "./embedding-prefix";
import { type ModelDefaults, resolveModelDefaults } from "./model-defaults";
import type {
  ChatMessage,
  ChatOptions,
  ChatResponse,
  EmbeddingOptions,
  InferenceProvider,
  TokenUsage,
} from "./provider";
import type { ProviderResolvedDefaults } from "./provider-defaults";
import { textFromContent, toFunctionTools, toToolCalls } from "./wire";

/** Subset of OpenRouter's `usage` block we read for accounting. */
type OpenRouterUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cost?: number | null;
};

/** OpenRouter's `usage` block, when returned, carries real tokens + cost. */
const toUsage = (usage: OpenRouterUsage | undefined): TokenUsage | undefined =>
  !usage
    ? undefined
    : {
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        totalTokens: usage.totalTokens,
        ...(usage.cost != null ? { costUsd: usage.cost } : {}),
      };

/** Map our ChatMessage[] to OpenRouter Message[] (role + content). */
const toSDKMessages = (
  messages: ChatMessage[],
): Array<{ role: "user" | "assistant" | "system"; content: string }> =>
  messages.map((m) => ({ role: m.role, content: m.content }));

const toNormalizedEmbedding = (
  embedding: number[] | string,
): number[] | null => (Array.isArray(embedding) ? embedding : null);

/** `think: false` turns reasoning off; unset or true keeps the model's default. */
export const reasoningOf = (
  think: boolean | undefined,
  effort: "none" | "minimal" = "none",
) => (think === false ? { reasoning: { effort } } : {});

/** OpenRouter answers 400 to effort "none" when a model always reasons. */
export const isMandatoryReasoningError = (error: Error): boolean =>
  /reasoning is mandatory/i.test(error.message);

/**
 * Wraps a raw JSON Schema (the `responseFormat` from {@link ChatOptions}) into
 * the OpenRouter SDK's `json_schema` response-format config so the model is
 * constrained server-side. Returns undefined when no schema is requested.
 */
export const toOpenRouterResponseFormat = (
  responseFormat: Record<string, unknown> | undefined,
) =>
  !responseFormat
    ? undefined
    : {
        type: "json_schema" as const,
        jsonSchema: {
          name: "renkonos_response",
          schema: responseFormat,
          // Keep strict: false so schemas with optional fields or open
          // `metadata: { type: "object" }` aren't rejected with HTTP 400 by
          // upstream providers (Meta, Google, OpenAI) that require
          // `additionalProperties: false` and every key in `required`.
          strict: false,
        },
      };

/**
 * Per-call SDK options. The SDK retries only 5XX by default, so a 429 burst
 * failed chunks outright; it honours Retry-After. Its default 1h retry
 * window is far past any caller's patience, so it is capped at 2 minutes.
 */
export const OPENROUTER_REQUEST_OPTIONS: RequestOptions = {
  retryCodes: ["429", "5XX"],
  retries: {
    strategy: "backoff",
    backoff: {
      initialInterval: 500,
      maxInterval: 30_000,
      exponent: 1.5,
      maxElapsedTime: 120_000,
    },
    retryConnectionErrors: true,
  },
};

export class OpenRouterProvider implements InferenceProvider {
  readonly #client: OpenRouter;
  readonly #models: ModelDefaults;
  /** Set when no API key is configured, so calls fail with a clear message. */
  readonly #apiKeyError: Error | null;

  /**
   * Hardcoded model ids were removed in favour of the `llm_models`
   * catalog; see `resolveModelDefaults` for the pin → catalog → Err
   * resolution order.
   */
  constructor(settings: Settings, resolved?: ProviderResolvedDefaults) {
    const config = settings.inference.openrouter;
    const apiKey = config?.apiKey || settings.apiKey;

    this.#apiKeyError = apiKey
      ? null
      : new Error(
          "OpenRouter API key not configured. Set inference.openrouter.apiKey or the top-level apiKey setting.",
        );
    this.#client = new OpenRouter({
      apiKey: apiKey || "unauthorized",
      httpReferer: "https://renkonos.ai",
      appTitle: "RenkonOS",
      // Bound each request so a stalled edge can't hang chat/embed forever.
      timeoutMs: settings.inference.requestTimeoutMs,
    });
    this.#models = resolveModelDefaults({
      label: "OpenRouter",
      configKey: "openrouter",
      config,
      resolved,
    });
  }

  /** Embedding model id, gated on a configured API key. */
  #requireEmbedding(model?: string): Result<string, Error> {
    return this.#apiKeyError
      ? err(this.#apiKeyError)
      : this.#models.requireEmbedding(model);
  }

  /** Completion model id, gated on a configured API key. */
  #requireCompletion(model?: string): Result<string, Error> {
    return this.#apiKeyError
      ? err(this.#apiKeyError)
      : this.#models.requireCompletion(model);
  }

  getDefaultEmbeddingModel(): Result<string, Error> {
    return this.#models.requireEmbedding();
  }

  getDefaultCompletionModel(): Result<string, Error> {
    return this.#models.requireCompletion();
  }

  verifyAvailability(): ResultAsync<void, Error> {
    // Cloud provider: model availability is enforced at request time, so this
    // is a no-op — except that a missing API key is surfaced here, giving an
    // actionable boot-time error instead of an opaque 401 on the first call.
    return this.#apiKeyError ? errAsync(this.#apiKeyError) : okAsync(undefined);
  }

  embed(
    text: string,
    options?: EmbeddingOptions,
  ): ResultAsync<number[], Error> {
    return fromResult(this.#requireEmbedding(options?.model)).flatMap((model) =>
      tryAsync(
        this.#client.embeddings.generate(
          {
            requestBody: {
              model,
              input: applyEmbeddingPrefix(model, options?.inputType, text),
            },
          },
          OPENROUTER_REQUEST_OPTIONS,
        ),
      ).andThen((response) => {
        if (typeof response === "string")
          return err(new Error("Unexpected embeddings response format"));
        const raw = response.data[0]?.embedding;
        if (raw === undefined)
          return err(new Error("Empty embedding returned from OpenRouter"));
        const vector = toNormalizedEmbedding(raw);
        return !vector
          ? err(new Error("Empty embedding returned from OpenRouter"))
          : ok(vector);
      }),
    );
  }

  embedBatch(
    texts: string[],
    options?: EmbeddingOptions,
  ): ResultAsync<number[][], Error> {
    return fromResult(this.#requireEmbedding(options?.model)).flatMap((model) =>
      tryAsync(
        this.#client.embeddings.generate(
          {
            requestBody: {
              model,
              input: texts.map((t) =>
                applyEmbeddingPrefix(model, options?.inputType, t),
              ),
            },
          },
          OPENROUTER_REQUEST_OPTIONS,
        ),
      ).andThen((response) => {
        if (typeof response === "string")
          return err(new Error("Unexpected embeddings response format"));
        const vectors = response.data
          .map((d) => toNormalizedEmbedding(d.embedding))
          .filter((v): v is number[] => v !== null);
        return vectors.length !== response.data.length
          ? err(
              new Error(
                "One or more embeddings returned in unsupported format",
              ),
            )
          : ok(vectors);
      }),
    );
  }

  readonly complete = completeViaChat(this);

  chat(
    messages: ChatMessage[],
    options?: ChatOptions,
  ): ResultAsync<ChatResponse, Error> {
    return fromResult(this.#requireCompletion(options?.model)).flatMap(
      (model) => {
        const send = (effort: "none" | "minimal") =>
          tryAsync(
            this.#client.chat.send(
              {
                chatRequest: {
                  messages: toSDKMessages(messages),
                  model,
                  // `stream: false` requests the non-streaming ChatResult shape
                  // at runtime; the SDK's overloads no longer narrow the return
                  // type on this literal, so we guard it below instead.
                  stream: false,
                  tools: toFunctionTools(options?.tools),
                  temperature: options?.temperature,
                  maxCompletionTokens: options?.maxTokens,
                  // Forward structured-output + tool-choice constraints so schema
                  // enforcement happens server-side instead of silently relying on
                  // the salvage parser (#111). Omitted when unset.
                  ...(toOpenRouterResponseFormat(options?.responseFormat)
                    ? {
                        responseFormat: toOpenRouterResponseFormat(
                          options?.responseFormat,
                        ),
                      }
                    : {}),
                  ...(options?.toolChoice
                    ? { toolChoice: options.toolChoice }
                    : {}),
                  // Honor `think: false`: reasoning models otherwise spend hidden
                  // reasoning tokens (billed, slow) on structured tasks.
                  ...reasoningOf(options?.think, effort),
                },
              },
              OPENROUTER_REQUEST_OPTIONS,
            ),
          );
        // "minimal" is only the fallback: it switches reasoning on for models
        // that have it off by default, and they can spend the whole budget.
        return send("none")
          .orElse((error) =>
            isMandatoryReasoningError(error)
              ? send("minimal")
              : errAsync(error),
          )
          .andThen((response) => {
            if (!("choices" in response))
              return err(new Error("Unexpected chat response format"));
            const message = response.choices[0]?.message;
            if (!message)
              return err(
                new Error("Empty completion returned from OpenRouter"),
              );

            const toolCalls = toToolCalls(message.toolCalls);
            return isErr(toolCalls)
              ? err(toolCalls.error)
              : ok({
                  content: textFromContent(message.content),
                  toolCalls: toolCalls.value,
                  usage: toUsage(response.usage),
                  model: response.model,
                });
          });
      },
    );
  }
}
