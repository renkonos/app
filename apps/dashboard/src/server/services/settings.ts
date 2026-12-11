import { match } from "@onrails/pattern";
import {
  EMBEDDING_DIMENSION,
  InferenceProviderSchema,
  type InferenceProviderType,
  type Settings,
  SettingsSchema,
} from "@renkonos/core";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { resolveContextWindow } from "~/server/agent/context-window";
import {
  type AgentCatalogDefault,
  type AgentModelDescriptor,
  getAgentModelDescriptor,
} from "~/server/agent/model";
import {
  getDashboardServices,
  resetDashboardServicesCache,
} from "~/server/agent/services";
import { authMiddleware } from "~/server/middleware/session";
import type { AgentModelInfoDto } from "./dto";
import { unwrapOrThrow } from "./unwrap";

/**
 * Strip sidecar secrets from the settings before they reach the browser. The
 * root loader ships this payload to the client for hydration, and no client
 * code reads these tokens — they exist only so server-side proxy routes can
 * authenticate to the sidecars. Tokens are env-sourced and re-merged on every
 * `SettingsLoader.load()`, so a saved-back payload missing them is harmless
 * (the env value re-populates on the next load). All stripped fields are
 * optional, so the result is still a valid `Settings`.
 */
export function redactSidecarSecrets(settings: Settings): Settings {
  const { reranker: _reranker, resolution: _resolution, ...rest } = settings;
  const { extraction, ...inferenceRest } = rest.inference;
  const voice = rest.voice;
  return {
    ...rest,
    inference: extraction
      ? { ...inferenceRest, extraction: omitSidecar(extraction) }
      : rest.inference,
    ...(voice
      ? {
          voice: {
            ...(voice.tts ? { tts: omitSidecar(voice.tts) } : {}),
            ...(voice.stt ? { stt: omitSidecar(voice.stt) } : {}),
          },
        }
      : {}),
  };
}

const omitSidecar = <T extends { sidecar?: unknown }>(
  value: T,
): Omit<T, "sidecar"> => {
  const { sidecar: _sidecar, ...rest } = value;
  return rest;
};

/** Get system settings (sidecar secrets stripped — safe to send to the browser). */
export const getSettings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async (): Promise<Settings> => {
    const loader = new SettingsLoader();
    return redactSidecarSecrets(await unwrapOrThrow(loader.load()));
  });

/** Which optional voice sidecars are configured. Booleans only — no secrets. */
export interface VoiceCapabilitiesDto {
  tts: boolean;
  stt: boolean;
}

/**
 * Voice capability flags for the chat UI (#191). Derived from the *unredacted*
 * settings so presence reflects real env config; returns only booleans so the
 * client learns whether to render voice controls without ever seeing a token.
 */
export const getVoiceCapabilities = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async (): Promise<VoiceCapabilitiesDto> => {
    const loader = new SettingsLoader();
    const settings = await unwrapOrThrow(loader.load());
    return {
      tts: settings.voice?.tts?.sidecar !== undefined,
      stt: settings.voice?.stt?.sidecar !== undefined,
    };
  });

/**
 * Enriches a resolved model descriptor with the context window so the chat UI
 * can render context-budget usage.
 *
 * Goes through the same resolver the chat turn uses, so the gauge and the
 * compaction budget can never disagree — they did while each looked the number
 * up for itself (#237). `source` rides along so the UI can distinguish "window
 * unknown" from a real number.
 */
async function withContextLength(
  descriptor: AgentModelDescriptor,
): Promise<AgentModelInfoDto> {
  const services = await getDashboardServices();
  const window = await resolveContextWindow(
    services.llmModelRepo,
    descriptor,
    services.settings,
  );
  return {
    ...descriptor,
    contextLength: window.tokens,
    contextWindowSource: window.source,
  };
}

/**
 * Resolve the active chat agent's provider + model id from settings.
 * Mirrors the resolution `runAgentTurn` uses (agent.completionModel →
 * inference.<provider>.completionModel → defaults). Surfaced in the chat UI
 * so users see what's actually responding.
 */
export const getAgentModelInfo = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async (): Promise<AgentModelInfoDto> => {
    const loader = new SettingsLoader();
    const settings = await unwrapOrThrow(loader.load());
    const services = await getDashboardServices();
    const provider =
      settings.inference.completionProvider ?? settings.inference.provider;
    const catalogDefault = await services.llmModelRepo
      .getDefault(provider, "completion")
      .match(
        (row): AgentCatalogDefault | undefined =>
          row
            ? {
                provider: row.provider,
                modelId: row.modelId,
                toolCalling: row.toolCalling,
              }
            : undefined,
        () => undefined,
      );
    return withContextLength(getAgentModelDescriptor(settings, catalogDefault));
  });

export type UpdateSettingsResult =
  | { ok: true }
  | {
      ok: false;
      error: {
        code: "embedding_dim_mismatch";
        message: string;
      };
    };

/**
 * Update system settings. Returns a discriminated result so the form can
 * render a specific validation message for known domain failures
 * (e.g. embedding-model dim mismatch) instead of a generic toast. Infra
 * failures (disk, repo) still throw at the server-fn boundary.
 */
export const updateSettings = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: Settings) => SettingsSchema.parse(data))
  .handler(async ({ data }): Promise<UpdateSettingsResult> => {
    const services = await getDashboardServices();
    const embeddingProvider =
      data.inference.embeddingProvider ?? data.inference.provider;
    const configuredEmbeddingModel = match(embeddingProvider)
      .with("ollama", () => data.inference.ollama?.embeddingModel)
      .with("openrouter", () => data.inference.openrouter?.embeddingModel)
      .with(
        "openai-compatible",
        () => data.inference.openaiCompatible?.embeddingModel,
      )
      .with("claude-cli", () => undefined)
      .exhaustive();

    if (configuredEmbeddingModel) {
      const catalog = await unwrapOrThrow(
        services.llmModelRepo.list({
          provider: embeddingProvider,
          role: "embedding",
        }),
      );
      const matched = catalog.find(
        (m) => m.modelId === configuredEmbeddingModel,
      );
      if (
        matched &&
        matched.embeddingDim !== null &&
        matched.embeddingDim !== EMBEDDING_DIMENSION
      ) {
        return {
          ok: false,
          error: {
            code: "embedding_dim_mismatch",
            message: `Embedding model "${configuredEmbeddingModel}" is ${matched.embeddingDim}-dim, but RenkonOS storage expects ${EMBEDDING_DIMENSION}-dim vectors.`,
          },
        };
      }
    }

    const loader = new SettingsLoader();
    await unwrapOrThrow(loader.save(data));
    resetDashboardServicesCache();
    return { ok: true };
  });

export const SwitchAgentModelInputSchema = z.object({
  provider: InferenceProviderSchema,
  modelId: z.string(),
});

export type SwitchAgentModelInput = z.infer<typeof SwitchAgentModelInputSchema>;

/** Settings key holding each provider's model pins. */
const PROVIDER_CONFIG_KEY = {
  ollama: "ollama",
  openrouter: "openrouter",
  "openai-compatible": "openaiCompatible",
  "claude-cli": "claudeCli",
} as const satisfies Record<InferenceProviderType, keyof Settings["inference"]>;

function pinCompletionModel(
  inference: Settings["inference"],
  provider: InferenceProviderType,
  modelId: string,
): Settings["inference"] {
  const key = PROVIDER_CONFIG_KEY[provider];
  return {
    ...inference,
    completionProvider: provider,
    [key]: { ...inference[key], completionModel: modelId },
  };
}

/**
 * Fast chat-side model switcher. Updates completion provider + model pin in
 * settings, clears `agent.completionModel` override, then returns the resolved
 * model descriptor used by the chat runtime.
 */
export const switchAgentModel = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: SwitchAgentModelInput) =>
    SwitchAgentModelInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<AgentModelInfoDto> => {
    const loader = new SettingsLoader();
    const settings = await unwrapOrThrow(loader.load());

    const nextSettings: Settings = {
      ...settings,
      agent: {
        ...settings.agent,
        completionModel: undefined,
      },
      inference: pinCompletionModel(
        settings.inference,
        data.provider,
        data.modelId,
      ),
    };

    await unwrapOrThrow(loader.save(nextSettings));
    resetDashboardServicesCache();

    return withContextLength(getAgentModelDescriptor(nextSettings));
  });
