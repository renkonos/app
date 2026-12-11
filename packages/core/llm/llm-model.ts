import { z } from "zod";
import { generatedUuid, metadataRecord, nullableDate } from "../lib/schema-kit";
import {
  InferenceProviderSchema,
  type InferenceProviderType,
} from "./inference-provider";

/** Catalog-facing alias for the canonical provider enum. */
export const LlmProviderSchema = InferenceProviderSchema;
export type LlmProvider = InferenceProviderType;

/**
 * Capability slot a model fills. `both` covers Ollama-style models that
 * are advertised generically (the runtime asks for either embedding or
 * completion against the same tag); cloud catalogs typically split.
 */
export const LlmModelRoleSchema = z.enum(["embedding", "completion", "both"]);
export type LlmModelRole = z.infer<typeof LlmModelRoleSchema>;

/**
 * Persisted catalog entry. Shape matches the `llm_models` Postgres
 * table; surfaced as a DTO so callers (server fns, dashboard) don't
 * import Drizzle row types directly.
 */
export const LlmModelSchema = z.object({
  id: generatedUuid(),
  provider: LlmProviderSchema,
  modelId: z.string().min(1),
  displayName: z.string().min(1),
  role: LlmModelRoleSchema.default("both"),
  contextLength: z.number().int().positive().nullable().default(null),
  embeddingDim: z.number().int().positive().nullable().default(null),
  toolCalling: z.boolean().default(true),
  enabled: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  metadata: metadataRecord(),
  lastSeenAt: nullableDate(),
  createdAt: z.date().default(() => new Date()),
  updatedAt: z.date().default(() => new Date()),
});

export type LlmModel = z.infer<typeof LlmModelSchema>;

/**
 * Input shape for `upsertModel`. `id` is generated server-side; every
 * other field is optional and merged into the existing row by natural
 * key (provider + modelId).
 */
export type LlmModelUpsertInput = Omit<
  Partial<z.infer<typeof LlmModelSchema>>,
  "id" | "isDefault" | "createdAt" | "updatedAt"
> & {
  provider: LlmProvider;
  modelId: string;
};
