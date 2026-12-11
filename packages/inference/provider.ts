import type { Result, ResultAsync } from "@onrails/result";
import type { EmbeddingInputType } from "./embedding-prefix";

export interface EmbeddingOptions {
  model?: string;
  traceId?: string;
  /**
   * The text's retrieval role. Drives the model-specific instruction prefix
   * (query vs. document); see {@link applyEmbeddingPrefix}. Omit for
   * non-retrieval embeddings — the text is then embedded verbatim.
   */
  inputType?: EmbeddingInputType;
}

export interface CompletionOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  traceId?: string;
  /** Sampling seed when the provider supports it (Ollama `options.seed`). */
  seed?: number;
  /** Cancels the call. Honoured by the claude-cli provider; others ignore it. */
  signal?: AbortSignal;
}

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatOptions extends CompletionOptions {
  tools?: ToolDefinition[];
  toolChoice?:
    | "auto"
    | "required"
    | { type: "function"; function: { name: string } };
  /**
   * Force structured output. When set, the model must emit content that
   * matches the given JSON Schema. Providers that support it (Ollama
   * `format`, OpenRouter `response_format.json_schema`) will enforce
   * the constraint server-side; the response's `content` will be a JSON
   * string parseable into the schema's shape.
   */
  responseFormat?: Record<string, unknown>;
  /**
   * Reasoning toggle for thinking-capable models (e.g. gemma4, deepseek-r1,
   * qwen3 on Ollama). Set `false` for structured tasks like extraction:
   * chain-of-thought bleeds into the message content and breaks JSON
   * parsing, and it's slower. Providers without thinking modes ignore it.
   */
  think?: boolean;
}

/**
 * Real token usage reported by a provider for a single chat call. Prefer
 * these over character-count estimates. `costUsd` is populated only when the
 * provider returns a real per-call cost (OpenRouter); local providers omit it.
 */
export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd?: number;
}

export interface ChatResponse {
  content: string;
  toolCalls?: {
    name: string;
    arguments: Record<string, unknown>;
  }[];
  /** Real provider-reported usage; absent when the provider omits it. */
  usage?: TokenUsage;
  /** Model the provider reports it served; absent when it does not say. */
  model?: string;
}

/**
 * Unified interface for LLM inference providers.
 */
export interface InferenceProvider {
  /**
   * Returns the default embedding model for this provider (e.g. OpenRouter
   * vs Ollama). Err when no model is configured (caller decides whether
   * to surface, fall back to an override, or fail-fast at the boundary).
   */
  getDefaultEmbeddingModel(): Result<string, Error>;

  /**
   * Verifies that the configured default models are reachable and available.
   * For Ollama this checks that the embedding/completion models are pulled
   * locally. For cloud providers it may noop or perform a lightweight ping.
   * Intended to run once at process startup so missing-model errors surface
   * with an actionable message instead of mid-pipeline.
   */
  verifyAvailability(): ResultAsync<void, Error>;

  /**
   * Generates a vector embedding for the given text.
   */
  embed(text: string, options?: EmbeddingOptions): ResultAsync<number[], Error>;

  /**
   * Generates embeddings for a batch of texts.
   */
  embedBatch(
    texts: string[],
    options?: EmbeddingOptions,
  ): ResultAsync<number[][], Error>;

  /**
   * Generates a text completion based on a prompt.
   */
  complete(
    prompt: string,
    options?: CompletionOptions,
  ): ResultAsync<string, Error>;

  /**
   * Performs a structured chat interaction, potentially using tools.
   */
  chat(
    messages: ChatMessage[],
    options?: ChatOptions,
  ): ResultAsync<ChatResponse, Error>;
}
