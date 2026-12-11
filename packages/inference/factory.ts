import { match } from "@onrails/pattern";
import type { InferenceProviderType, Settings } from "@renkonos/core";
import { ClaudeCliProvider } from "./claude-cli-provider";
import { HybridInferenceProvider } from "./hybrid-provider";
import { LoggingInferenceProvider } from "./logging-provider";
import { OllamaProvider } from "./ollama-provider";
import { OpenAiCompatibleProvider } from "./openai-compatible-provider";
import { OpenRouterProvider } from "./openrouter-provider";
import type { InferenceProvider } from "./provider";
import type { ResolvedDefaultsMap } from "./provider-defaults";

const buildConcrete = (
  type: InferenceProviderType,
  settings: Settings,
  resolved: ResolvedDefaultsMap,
): InferenceProvider =>
  match(type)
    .with("ollama", () => new OllamaProvider(settings, resolved.ollama))
    .with(
      "openrouter",
      () => new OpenRouterProvider(settings, resolved.openrouter),
    )
    .with(
      "openai-compatible",
      () =>
        new OpenAiCompatibleProvider(settings, resolved["openai-compatible"]),
    )
    .with(
      "claude-cli",
      () => new ClaudeCliProvider(settings, resolved["claude-cli"]),
    )
    .exhaustive();

/**
 * Creates an InferenceProvider based on the provided settings, with
 * optional resolved model defaults sourced from the `llm_models`
 * catalog. Boot paths that have access to the storage layer should
 * pass `resolved` (see `resolveInferenceDefaults` in
 * `apps/dashboard/src/lib/server/llm-models.ts`); legacy callers
 * without a repo can omit it and rely on settings.json pins.
 *
 * Provider routing per task type (embedding vs completion):
 * - If `inference.embeddingProvider` / `inference.completionProvider` are
 *   set, they win.
 * - Otherwise both fall back to `inference.provider`.
 * - When the two end up identical, returns a single concrete provider.
 * - When they differ, returns a HybridInferenceProvider that routes per
 *   method.
 *
 * Either way the result is wrapped in LoggingInferenceProvider.
 */
export function createInferenceProvider(
  settings: Settings,
  resolved: ResolvedDefaultsMap = {},
): InferenceProvider {
  const inf = settings.inference;
  const embedType: InferenceProviderType =
    inf.embeddingProvider ?? inf.provider;
  const completionType: InferenceProviderType =
    inf.completionProvider ?? inf.provider;

  const inner =
    embedType === completionType
      ? buildConcrete(embedType, settings, resolved)
      : new HybridInferenceProvider(
          buildConcrete(embedType, settings, resolved),
          buildConcrete(completionType, settings, resolved),
        );

  return new LoggingInferenceProvider(inner);
}
