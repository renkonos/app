import { compareNames } from "~/lib/compare-names";
import type { LlmModelDto } from "~/server/services";

export type EvalProvider = "ollama" | "openrouter";

/**
 * `provider` omitted means "any" — used for answer/judge models, which have
 * no per-run provider override (they run on whatever `settings.inference`
 * already routes completions through).
 */
export const evalModelsFor = (
  llmModels: LlmModelDto[],
  provider: EvalProvider | undefined,
  role: "embedding" | "completion",
): LlmModelDto[] =>
  llmModels
    .filter(
      (m) =>
        m.enabled &&
        (provider === undefined || m.provider === provider) &&
        (m.role === role || m.role === "both"),
    )
    .sort((a, b) => compareNames(a.modelId, b.modelId));
