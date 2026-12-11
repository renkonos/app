import type { LlmModelRole, LlmProvider } from "@renkonos/core";
import type { LlmModelDto } from "~/server/services";

export const modelsFor = (
  llmModels: LlmModelDto[],
  provider: LlmProvider,
  role: LlmModelRole,
): LlmModelDto[] =>
  llmModels
    .filter(
      (m) =>
        m.enabled &&
        m.provider === provider &&
        (m.role === role || m.role === "both"),
    )
    .sort((a, b) => a.modelId.localeCompare(b.modelId));
