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
