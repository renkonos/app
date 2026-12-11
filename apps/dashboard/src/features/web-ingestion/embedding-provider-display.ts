import { match } from "@onrails/pattern";
import type { Settings } from "@renkonos/core";

type Inference = Settings["inference"] | undefined;

/** Provider actually used for embeddings — per-task override, else default. */
export const resolveEmbeddingProvider = (inference: Inference): string =>
  inference?.embeddingProvider ?? inference?.provider ?? "ollama";

/**
 * Configured embedding model label for the Pipeline Parameters card.
 * Pure + exported so it can be smoke tested against an unexpected provider
 * string; the `.otherwise()` fallback keeps a stale client build from
 * white-screening on a provider it doesn't recognize.
 */
export function embeddingModelLabel(inference: Inference): string {
  const provider = resolveEmbeddingProvider(inference);
  return match(provider)
    .with("ollama", () => inference?.ollama?.embeddingModel ?? "—")
    .with("openrouter", () => inference?.openrouter?.embeddingModel ?? "—")
    .with(
      "openai-compatible",
      () => inference?.openaiCompatible?.embeddingModel ?? "—",
    )
    .otherwise(() => "—");
}

/** Placeholder model id for the ingestion form's embedding override field. */
export function embeddingModelPlaceholder(inference: Inference): string {
  const provider = resolveEmbeddingProvider(inference);
  return match(provider)
    .with(
      "ollama",
      () => inference?.ollama?.embeddingModel ?? "nomic-embed-text:latest",
    )
    .with(
      "openrouter",
      () => inference?.openrouter?.embeddingModel ?? "text-embedding-3-small",
    )
    .with(
      "openai-compatible",
      () =>
        inference?.openaiCompatible?.embeddingModel ?? "text-embedding-model",
    )
    .otherwise(() => "text-embedding-model");
}
