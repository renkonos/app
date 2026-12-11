import {
  errAsync,
  isOk,
  okAsync,
  type Result,
  type ResultAsync,
} from "@onrails/result";
import { fromResult, type Settings, tryAsync } from "@renkonos/core";
import { Ollama } from "ollama";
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
import { createTimeoutFetch } from "./request-timeout";
import { toFunctionTools } from "./wire";

/**
 * Last-resort embedding model when neither config nor catalog provides one.
 * BGE-M3 (1024-dim, MIT) is the default corpus embedder; matches
 * EMBEDDING_DIMENSION. Requires `ollama pull bge-m3`.
 */
const DEFAULT_OLLAMA_EMBEDDING_MODEL = "bge-m3:latest";

type OllamaProviderOptions = {
  fetchImpl?: typeof fetch;
};

export class OllamaProvider implements InferenceProvider {
  readonly #ollama: Ollama;
  readonly #models: ModelDefaults;
  readonly #fetch: typeof fetch;
  readonly #baseUrl: string;

  /**
   * Embedding resolution: explicit config pin → catalog default → the
   * built-in `DEFAULT_OLLAMA_EMBEDDING_MODEL` (so embedding never errs).
   * Completion has no hardcoded fallback — boot must pass `resolved`
   * (from the catalog) or settings must pin one, otherwise `chat()`
   * errors with a helpful message.
   */
  constructor(
    settings: Settings,
    resolved?: ProviderResolvedDefaults,
    options?: OllamaProviderOptions,
  ) {
    const config = settings.inference.ollama;
    const baseUrl = config?.host || settings.ollamaHost;
    this.#baseUrl = baseUrl;
    this.#fetch =
      options?.fetchImpl ??
      createTimeoutFetch(settings.inference.requestTimeoutMs);
    this.#ollama = new Ollama({
      host: baseUrl,
      // Ollama's client has no per-request timeout; inject one via fetch so a
      // hung server can't wedge chat/embed indefinitely.
      fetch: this.#fetch,
    });
    this.#models = resolveModelDefaults({
      label: "Ollama",
      configKey: "ollama",
      config,
      resolved,
      embeddingFallback: DEFAULT_OLLAMA_EMBEDDING_MODEL,
    });
  }

  getDefaultEmbeddingModel(): Result<string, Error> {
    return this.#models.requireEmbedding();
  }

  getDefaultCompletionModel(): Result<string, Error> {
    return this.#models.requireCompletion();
  }

  verifyAvailability(): ResultAsync<void, Error> {
    return tryAsync(this.#ollama.list()).andThen((response) => {
      const installed = new Set(response.models.map((m) => m.name));
      const required = [
        this.#models.requireEmbedding(),
        this.#models.requireCompletion(),
      ]
        .filter(isOk)
        .map((r) => r.value);
      const matches = (tag: string) =>
        installed.has(tag) || installed.has(`${tag}:latest`);
      const missing = required.filter((tag) => !matches(tag));
      if (missing.length === 0) return okAsync(undefined);
      const cmd = missing.map((m) => `  ollama pull ${m}`).join("\n");
      return errAsync(
        new Error(
          `Ollama is missing required models: ${missing.join(", ")}.\n` +
            `Pull them and retry:\n${cmd}`,
        ),
      );
    });
  }

  embed(
    text: string,
    options?: EmbeddingOptions,
  ): ResultAsync<number[], Error> {
    return fromResult(this.#models.requireEmbedding(options?.model)).flatMap(
      (model) =>
        tryAsync(
          this.#ollama.embeddings({
            model,
            prompt: applyEmbeddingPrefix(model, options?.inputType, text),
          }),
        ).map((response) => response.embedding),
    );
  }

  embedBatch(
    texts: string[],
    options?: EmbeddingOptions,
  ): ResultAsync<number[][], Error> {
    return fromResult(this.#models.requireEmbedding(options?.model)).flatMap(
      (model) => {
        const input = texts.map((text) =>
          applyEmbeddingPrefix(model, options?.inputType, text),
        );
        return tryAsync(
          this.#fetch(`${this.#baseUrl}/api/embed`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model, input }),
          }),
        ).flatMap((response) =>
          !response.ok
            ? errAsync(
                new Error(
                  `Ollama embed request failed: ${response.status} ${response.statusText}`,
                ),
              )
            : tryAsync(
                response.json() as Promise<{ embeddings: number[][] }>,
              ).map((data) => data.embeddings),
        );
      },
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
        tryAsync(
          this.#ollama.chat({
            model,
            messages,
            tools: toFunctionTools(options?.tools),
            format: options?.responseFormat as
              | string
              | Record<string, unknown>
              | undefined,
            // Reasoning models (gemma4, deepseek-r1, qwen3) otherwise leak
            // chain-of-thought into `message.content`. Only forwarded when
            // the caller is explicit; non-thinking models ignore it.
            ...(options?.think !== undefined ? { think: options.think } : {}),
            options: {
              temperature: options?.temperature,
              num_predict: options?.maxTokens,
              ...(options?.seed !== undefined ? { seed: options.seed } : {}),
            },
          }),
        ).map((response) => {
          const toolCalls = response.message.tool_calls?.map((tc) => ({
            name: tc.function.name,
            arguments: tc.function.arguments as Record<string, unknown>,
          }));

          const promptTokens = response.prompt_eval_count ?? 0;
          const completionTokens = response.eval_count ?? 0;
          return {
            content: response.message.content,
            toolCalls,
            usage: {
              promptTokens,
              completionTokens,
              totalTokens: promptTokens + completionTokens,
            },
          };
        }),
    );
  }
}
