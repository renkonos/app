import { err, isErr, ok, type Result, type ResultAsync } from "@onrails/result";
import {
  createHttpClient,
  fromResult,
  type Settings,
  sharedCircuitRegistry,
} from "@renkonos/core";
import { z } from "zod";
import { applyEmbeddingPrefix } from "./embedding-prefix";
import { type ModelDefaults, resolveModelDefaults } from "./model-defaults";
import type {
  ChatMessage,
  ChatOptions,
  ChatResponse,
  CompletionOptions,
  EmbeddingOptions,
  InferenceProvider,
} from "./provider";
import type { ProviderResolvedDefaults } from "./provider-defaults";
import {
  parseWith,
  textFromContent,
  toFunctionTools,
  toToolCalls,
} from "./wire";

export const DEFAULT_OPENAI_COMPATIBLE_BASE_URL = "http://localhost:8000/v1";

const EmbeddingResponseSchema = z.object({
  data: z.array(
    z.object({
      embedding: z.array(z.number()),
    }),
  ),
});

const ChatCompletionResponseSchema = z.object({
  choices: z.array(
    z.object({
      message: z.object({
        content: z
          .union([
            z.string(),
            z.array(
              z.object({
                type: z.string(),
                text: z.string().optional(),
              }),
            ),
            z.null(),
          ])
          .optional(),
        tool_calls: z
          .array(
            z.object({
              function: z.object({
                name: z.string(),
                arguments: z.string(),
              }),
            }),
          )
          .optional(),
      }),
    }),
  ),
  usage: z
    .object({
      prompt_tokens: z.number(),
      completion_tokens: z.number(),
      total_tokens: z.number(),
    })
    .optional(),
});

type OpenAiCompatibleProviderOptions = {
  fetchImpl?: typeof fetch;
};

const toOpenAiResponseFormat = (
  schema: Record<string, unknown> | undefined,
):
  | {
      type: "json_schema";
      json_schema: {
        name: string;
        schema: Record<string, unknown>;
        strict: boolean;
      };
    }
  | undefined =>
  !schema
    ? undefined
    : {
        type: "json_schema",
        json_schema: {
          name: "renkonos_response",
          schema,
          // Non-strict for the same reason as `toOpenRouterResponseFormat`:
          // strict mode 400s on optional fields and open object schemas.
          strict: false,
        },
      };

export class OpenAiCompatibleProvider implements InferenceProvider {
  readonly #http: ReturnType<typeof createHttpClient>;
  readonly #models: ModelDefaults;

  constructor(
    settings: Settings,
    resolved?: ProviderResolvedDefaults,
    options: OpenAiCompatibleProviderOptions = {},
  ) {
    const config = settings.inference.openaiCompatible;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (config?.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

    this.#http = createHttpClient({
      baseUrl: (config?.baseUrl ?? DEFAULT_OPENAI_COMPATIBLE_BASE_URL).replace(
        /\/$/,
        "",
      ),
      headers,
      timeoutMs: settings.inference.requestTimeoutMs,
      // Retry applies only to idempotent methods (GET/HEAD/OPTIONS) per the
      // http client's default retryMethods — i.e. it hardens the boot-time
      // `verifyAvailability` GET /models against a transient 5xx. The inference
      // POSTs (/embeddings, /chat/completions) are intentionally NOT retried:
      // a completion retry could double-charge or duplicate side effects. That
      // rules out `RPC_RETRY_METHODS` here even though the sidecars use it.
      retry: { retries: 1, retryDelayMs: 300 },
      // The breaker replays nothing, so it's safe on a metered provider: after
      // repeated failures it stops spending `requestTimeoutMs` per call in a
      // batch and surfaces CircuitOpenError instead.
      circuitBreaker: { registry: sharedCircuitRegistry() },
      fetchImpl: options.fetchImpl,
    });
    this.#models = resolveModelDefaults({
      label: "OpenAI-compatible",
      configKey: "openaiCompatible",
      config,
      resolved,
    });
  }

  getDefaultEmbeddingModel(): Result<string, Error> {
    return this.#models.requireEmbedding();
  }

  getDefaultCompletionModel(): Result<string, Error> {
    return this.#models.requireCompletion();
  }

  verifyAvailability(): ResultAsync<void, Error> {
    return this.#http
      .request("/models", { method: "GET" })
      .map(() => undefined);
  }

  embed(
    text: string,
    options?: EmbeddingOptions,
  ): ResultAsync<number[], Error> {
    return fromResult(this.#models.requireEmbedding(options?.model)).flatMap(
      (model) =>
        this.#http
          .json<unknown>("/embeddings", {
            method: "POST",
            body: JSON.stringify({
              model,
              input: applyEmbeddingPrefix(model, options?.inputType, text),
            }),
          })
          .andThen(parseWith(EmbeddingResponseSchema))
          .andThen((response) => {
            const vector = response.data[0]?.embedding;
            return vector
              ? ok(vector)
              : err(
                  new Error(
                    "Empty embedding returned from OpenAI-compatible provider",
                  ),
                );
          }),
    );
  }

  embedBatch(
    texts: string[],
    options?: EmbeddingOptions,
  ): ResultAsync<number[][], Error> {
    return fromResult(this.#models.requireEmbedding(options?.model)).flatMap(
      (model) =>
        this.#http
          .json<unknown>("/embeddings", {
            method: "POST",
            body: JSON.stringify({
              model,
              input: texts.map((t) =>
                applyEmbeddingPrefix(model, options?.inputType, t),
              ),
            }),
          })
          .andThen(parseWith(EmbeddingResponseSchema))
          .map((response) => response.data.map((row) => row.embedding)),
    );
  }

  complete(
    prompt: string,
    options?: CompletionOptions,
  ): ResultAsync<string, Error> {
    return this.chat([{ role: "user", content: prompt }], options).map(
      (res) => res.content,
    );
  }

  chat(
    messages: ChatMessage[],
    options?: ChatOptions,
  ): ResultAsync<ChatResponse, Error> {
    return fromResult(this.#models.requireCompletion(options?.model)).flatMap(
      (model) =>
        this.#http
          .json<unknown>("/chat/completions", {
            method: "POST",
            body: JSON.stringify({
              model,
              messages,
              tools: toFunctionTools(options?.tools),
              tool_choice: options?.toolChoice,
              temperature: options?.temperature,
              max_tokens: options?.maxTokens,
              response_format: toOpenAiResponseFormat(options?.responseFormat),
            }),
          })
          .andThen(parseWith(ChatCompletionResponseSchema))
          .andThen((response) => {
            const message = response.choices[0]?.message;
            if (!message) {
              return err(
                new Error(
                  "Empty completion returned from OpenAI-compatible provider",
                ),
              );
            }

            const toolCalls = toToolCalls(message.tool_calls);
            const usage = response.usage;
            return isErr(toolCalls)
              ? err(toolCalls.error)
              : ok({
                  content: textFromContent(message.content),
                  toolCalls: toolCalls.value,
                  ...(usage
                    ? {
                        usage: {
                          promptTokens: usage.prompt_tokens,
                          completionTokens: usage.completion_tokens,
                          totalTokens: usage.total_tokens,
                        },
                      }
                    : {}),
                });
          }),
    );
  }
}
