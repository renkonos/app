import type { Result, ResultAsync } from "@onrails/result";
import { logger, toLoggableError } from "@renkonos/core";
import type {
  ChatMessage,
  ChatOptions,
  ChatResponse,
  CompletionOptions,
  EmbeddingOptions,
  InferenceProvider,
  TokenUsage,
} from "./provider";

type LogFields = Record<string, unknown>;

/**
 * Real provider-reported usage for telemetry. Absent when the provider omits
 * a usage block; callers then fall back to char-count estimates upstream.
 */
const usageFields = (usage: TokenUsage | undefined): LogFields =>
  !usage
    ? {}
    : {
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        totalTokens: usage.totalTokens,
        ...(usage.costUsd != null ? { costUsd: usage.costUsd } : {}),
      };

/**
 * Times a provider call and logs one debug line on success (with
 * call-specific output fields) or one error line on failure.
 */
function instrument<T>(
  label: string,
  context: LogFields,
  outputFields: (value: T) => LogFields,
  task: ResultAsync<T, Error>,
): ResultAsync<T, Error> {
  const start = performance.now();
  return task
    .map((value) => {
      logger.debug(
        {
          ...context,
          duration: performance.now() - start,
          ...outputFields(value),
        },
        `${label} Success`,
      );
      return value;
    })
    .mapErr((error) => {
      logger.error(
        {
          ...context,
          duration: performance.now() - start,
          error: toLoggableError(error),
        },
        `${label} Error`,
      );
      return error;
    });
}

/**
 * A decorator for InferenceProvider that adds logging for all calls.
 */
export class LoggingInferenceProvider implements InferenceProvider {
  readonly #inner: InferenceProvider;

  constructor(inner: InferenceProvider) {
    this.#inner = inner;
  }

  getDefaultEmbeddingModel(): Result<string, Error> {
    return this.#inner.getDefaultEmbeddingModel();
  }

  verifyAvailability(): ResultAsync<void, Error> {
    return this.#inner.verifyAvailability();
  }

  embed(
    text: string,
    options?: EmbeddingOptions,
  ): ResultAsync<number[], Error> {
    return instrument(
      "LLM Embed",
      {
        traceId: options?.traceId,
        model: options?.model,
        inputLength: text.length,
      },
      () => ({}),
      this.#inner.embed(text, options),
    );
  }

  embedBatch(
    texts: string[],
    options?: EmbeddingOptions,
  ): ResultAsync<number[][], Error> {
    return instrument(
      "LLM Embed Batch",
      {
        traceId: options?.traceId,
        model: options?.model,
        batchSize: texts.length,
        totalLength: texts.reduce((acc, t) => acc + t.length, 0),
      },
      () => ({}),
      this.#inner.embedBatch(texts, options),
    );
  }

  complete(
    prompt: string,
    options?: CompletionOptions,
  ): ResultAsync<string, Error> {
    return instrument(
      "LLM Complete",
      {
        traceId: options?.traceId,
        model: options?.model,
        inputLength: prompt.length,
      },
      (result) => ({ outputLength: result.length }),
      this.#inner.complete(prompt, options),
    );
  }

  chat(
    messages: ChatMessage[],
    options?: ChatOptions,
  ): ResultAsync<ChatResponse, Error> {
    return instrument(
      "LLM Chat",
      {
        traceId: options?.traceId,
        model: options?.model,
        messageCount: messages.length,
        inputLength: messages.reduce((acc, m) => acc + m.content.length, 0),
      },
      (result) => ({
        outputLength: result.content.length,
        toolCallCount: result.toolCalls?.length ?? 0,
        ...usageFields(result.usage),
      }),
      this.#inner.chat(messages, options),
    );
  }
}
