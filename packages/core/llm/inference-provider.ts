import { z } from "zod";

export const InferenceProviderSchema = z.enum([
  "ollama",
  "openrouter",
  "openai-compatible",
  "claude-cli",
]);

export type InferenceProviderType = z.infer<typeof InferenceProviderSchema>;
