import { type Result, ResultAsync } from "@onrails/result";
import type {
  ChatMessage,
  ChatOptions,
  ChatResponse,
  CompletionOptions,
  EmbeddingOptions,
  InferenceProvider,
} from "./provider";

/**
 * Routes embedding calls (`embed`, `embedBatch`, `getDefaultEmbeddingModel`)
 * to one underlying provider and completion calls (`chat`, `complete`) to
 * another. Used when a user configures different providers per task type
 * (e.g. local Ollama for embeddings + cloud OpenRouter for completion).
 */
export class HybridInferenceProvider implements InferenceProvider {
  readonly #embeddingProvider: InferenceProvider;
  readonly #completionProvider: InferenceProvider;

  constructor(
    embeddingProvider: InferenceProvider,
    completionProvider: InferenceProvider,
  ) {
    this.#embeddingProvider = embeddingProvider;
    this.#completionProvider = completionProvider;
  }

  getDefaultEmbeddingModel(): Result<string, Error> {
    return this.#embeddingProvider.getDefaultEmbeddingModel();
  }

  verifyAvailability(): ResultAsync<void, Error> {
    return ResultAsync.combine([
      this.#embeddingProvider.verifyAvailability(),
      this.#completionProvider.verifyAvailability(),
    ]).map(() => undefined);
  }

  embed(
    text: string,
    options?: EmbeddingOptions,
  ): ResultAsync<number[], Error> {
    return this.#embeddingProvider.embed(text, options);
  }

  embedBatch(
    texts: string[],
    options?: EmbeddingOptions,
  ): ResultAsync<number[][], Error> {
    return this.#embeddingProvider.embedBatch(texts, options);
  }

  complete(
    prompt: string,
    options?: CompletionOptions,
  ): ResultAsync<string, Error> {
    return this.#completionProvider.complete(prompt, options);
  }

  chat(
    messages: ChatMessage[],
    options?: ChatOptions,
  ): ResultAsync<ChatResponse, Error> {
    return this.#completionProvider.chat(messages, options);
  }
}
