import { err, ok, type Result } from "@onrails/result";
import type { ProviderResolvedDefaults } from "./provider-defaults";

type ModelDefaultsParams = {
  /** Human label for error messages, e.g. "OpenRouter". */
  label: string;
  /** Settings key for error messages, e.g. "openrouter". */
  configKey: string;
  /** The provider's settings.json block (explicit user pin — wins). */
  config?: { embeddingModel?: string; completionModel?: string };
  /** Catalog-resolved defaults threaded in at boot (fills when no pin). */
  resolved?: ProviderResolvedDefaults;
  /** Last-resort built-in (only Ollama embedding has one). */
  embeddingFallback?: string;
};

export type ModelDefaults = {
  requireEmbedding(override?: string): Result<string, Error>;
  requireCompletion(override?: string): Result<string, Error>;
};

/**
 * Per-provider default-model resolution, shared by every provider:
 * settings pin → catalog default → optional built-in fallback → Err
 * with an actionable message. Explicit user intent beats the
 * discovery-driven fallback.
 */
export function resolveModelDefaults(
  params: ModelDefaultsParams,
): ModelDefaults {
  const embedding =
    params.config?.embeddingModel ||
    params.resolved?.embeddingModel ||
    params.embeddingFallback ||
    null;
  const completion =
    params.config?.completionModel || params.resolved?.completionModel || null;

  const require =
    (kind: "embedding" | "completion", model: string | null) =>
    (override?: string): Result<string, Error> => {
      const picked = override || model;
      return picked
        ? ok(picked)
        : err(
            new Error(
              `${params.label} ${kind}: no model configured (pass ` +
                `options.model, set inference.${params.configKey}.${kind}Model ` +
                "in settings, or seed the model catalog).",
            ),
          );
    };

  return {
    requireEmbedding: require("embedding", embedding),
    requireCompletion: require("completion", completion),
  };
}
