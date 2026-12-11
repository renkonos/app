import {
  type JsonObject,
  type LlmModel,
  LlmModelRoleSchema,
  LlmProviderSchema,
} from "@renkonos/core";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { refreshAllCatalogs } from "@renkonos/inference";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getDashboardServices } from "~/server/agent/services";
import { authMiddleware } from "~/server/middleware/session";
import { unwrapOrThrow } from "./unwrap";

/**
 * Wire-format LlmModel for the dashboard: replaces the catalog row's
 * `metadata: Record<string, unknown>` with `JsonObject` so TanStack
 * Start's serialization checker recognises it as transportable.
 * Dates pass through as-is (Start handles them).
 */
export type LlmModelDto = Omit<LlmModel, "metadata"> & {
  metadata: JsonObject;
};

const toDto = (row: LlmModel): LlmModelDto => ({
  ...row,
  // Discovery may stash arbitrary metadata; cast through to the
  // narrower JSON type. Anything non-serialisable would already
  // have failed the Drizzle write that produced this row, so this
  // cast is sound at runtime.
  metadata: (row.metadata ?? {}) as JsonObject,
});

export const ListLlmModelsInputSchema = z.object({
  provider: LlmProviderSchema.optional(),
  role: LlmModelRoleSchema.optional(),
});

export type ListLlmModelsInput = z.infer<typeof ListLlmModelsInputSchema>;

/**
 * Returns catalog rows filtered by provider/role. Drives the
 * model-selection dropdowns in the settings card and any other UI
 * that needs to enumerate available models.
 */
export const listLlmModels = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: ListLlmModelsInput) => ListLlmModelsInputSchema.parse(data))
  .handler(async ({ data }): Promise<LlmModelDto[]> => {
    const services = await getDashboardServices();
    const rows = await unwrapOrThrow(
      services.llmModelRepo.list({
        provider: data.provider,
        role: data.role,
      }),
    );
    return rows.map(toDto);
  });

export type RefreshLlmCatalogResult = {
  ollama: number;
  openrouter: number;
  openaiCompatible: number;
};

/**
 * Re-runs discovery against every configured provider, upserting
 * model rows into the catalog. Safe to call repeatedly — `lastSeenAt`
 * is the only field discovery overwrites for an existing row, so
 * user pins (`isDefault`, `toolCalling` overrides) survive.
 */
export const refreshLlmCatalog = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async (): Promise<RefreshLlmCatalogResult> => {
    const loader = new SettingsLoader();
    const settings = await unwrapOrThrow(loader.load());
    const services = await getDashboardServices();
    return unwrapOrThrow(refreshAllCatalogs(settings, services.llmModelRepo));
  });

export const SetDefaultLlmModelInputSchema = z.object({
  provider: LlmProviderSchema,
  role: LlmModelRoleSchema,
  modelId: z.string(),
});

export type SetDefaultLlmModelInput = z.infer<
  typeof SetDefaultLlmModelInputSchema
>;

/**
 * Promotes a single (provider, modelId) row to the default for the
 * given role. Clears any existing default for the same pairing first
 * so the partial unique index never trips.
 */
export const setDefaultLlmModel = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: SetDefaultLlmModelInput) =>
    SetDefaultLlmModelInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<LlmModelDto> => {
    const services = await getDashboardServices();
    const row = await unwrapOrThrow(services.llmModelRepo.setDefault(data));
    return toDto(row);
  });

export const SetLlmModelToolCallingInputSchema = z.object({
  id: z.string(),
  toolCalling: z.boolean(),
});

export type SetLlmModelToolCallingInput = z.infer<
  typeof SetLlmModelToolCallingInputSchema
>;

/**
 * Manual override for the tool-calling flag on a catalog row. Use to
 * flip a model the discovery pass mis-classified, without waiting for
 * the next catalog refresh.
 */
export const setLlmModelToolCalling = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: SetLlmModelToolCallingInput) =>
    SetLlmModelToolCallingInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<LlmModelDto> => {
    const services = await getDashboardServices();
    const row = await unwrapOrThrow(
      services.llmModelRepo.setToolCalling(data.id, data.toolCalling),
    );
    return toDto(row);
  });
