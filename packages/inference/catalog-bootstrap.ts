import { V } from "@authaz/vorpal-ts/fn";
import { okAsync, ResultAsync } from "@onrails/result";
import {
  type LlmModel,
  type LlmModelRole,
  type LlmProvider,
  logger,
  type Settings,
} from "@renkonos/core";
import type { LlmModelRepository } from "@renkonos/storage";
import { refreshAllCatalogs } from "./model-catalog";
import {
  type ResolvedDefaultsMap,
  resolveExtractionProvider,
} from "./provider-defaults";

type SeedLlmCatalogResult = {
  seeded: boolean;
  ollama: number;
  openrouter: number;
  openaiCompatible: number;
};

/**
 * If the `llm_models` catalog is empty, run a discovery pass against
 * every configured provider, then promote a sensible first default
 * per (provider, role) so subsequent boots don't have to re-discover
 * just to resolve a model id.
 *
 * Failure modes:
 *   - Discovery network error: logged + swallowed; no rows seeded. The
 *     next call to `resolveAgentModel` will throw, which is the
 *     desired behavior — better than silently using a stale hardcoded
 *     model id.
 *   - Settings has a pinned `inference.<provider>.<x>Model` already:
 *     no-op (resolution will use the pin regardless of what's in the
 *     catalog).
 */
export const seedLlmCatalogIfEmpty = (
  repo: LlmModelRepository,
  settings: Settings,
): ResultAsync<SeedLlmCatalogResult, Error> =>
  repo.isEmpty().andThen(
    (empty): ResultAsync<SeedLlmCatalogResult, Error> =>
      !empty
        ? okAsync({
            seeded: false,
            ollama: 0,
            openrouter: 0,
            openaiCompatible: 0,
          })
        : refreshAllCatalogs(settings, repo).andThen((counts) => {
            logger.info(
              { ...counts },
              "model-catalog: seeded llm_models from provider discovery",
            );
            return promoteFirstDefaults(repo, settingsPins(settings)).map(
              () => ({
                seeded: true,
                ...counts,
              }),
            );
          }),
  );

/**
 * Resolves per-provider model defaults from the catalog into the shape
 * `createInferenceProvider` consumes. Used at boot to thread DB-driven
 * defaults into the inference factory; falls back to settings.json
 * pins when the catalog has no row for a (provider, role) pairing.
 */
export function resolveInferenceDefaults(
  repo: LlmModelRepository,
  settings: Settings,
): ResultAsync<ResolvedDefaultsMap, Error> {
  const inf = settings.inference;
  const embedProvider = inf.embeddingProvider ?? inf.provider;
  const completionProvider = inf.completionProvider ?? inf.provider;
  const extractionProvider = resolveExtractionProvider(settings);
  const providers = V.distinct([
    embedProvider,
    completionProvider,
    extractionProvider,
  ]);

  return ResultAsync.combine(
    providers.map((provider) =>
      ResultAsync.combine([
        repo.getDefault(provider, "embedding"),
        repo.getDefault(provider, "completion"),
      ]).map(([embedding, completion]) => ({
        provider,
        embeddingModel: embedding?.modelId,
        completionModel: completion?.modelId,
      })),
    ),
  ).map(
    (rows) =>
      Object.fromEntries(
        rows.map(({ provider, embeddingModel, completionModel }) => [
          provider,
          { embeddingModel, completionModel },
        ]),
      ) as ResolvedDefaultsMap,
  );
}

/**
 * Boot-time inference wiring shared by every long-running entrypoint
 * (MCP server, ingestion worker): seed the `llm_models` catalog if it's
 * empty, then resolve the per-provider defaults `createInferenceProvider`
 * consumes. Both phases self-recover — a discovery outage or a resolution
 * failure logs under `label` and degrades to settings.json pins (empty
 * map) rather than blocking startup, so this never rejects.
 */
export async function bootstrapInferenceDefaults(
  repo: LlmModelRepository,
  settings: Settings,
  label: string,
): Promise<ResolvedDefaultsMap> {
  await seedLlmCatalogIfEmpty(repo, settings).match(
    (result) => {
      if (result.seeded) {
        logger.info(
          {
            ollama: result.ollama,
            openrouter: result.openrouter,
            openaiCompatible: result.openaiCompatible,
          },
          `${label}: seeded llm_models catalog on first boot`,
        );
      }
    },
    (err) => {
      logger.warn(
        { err: err.message },
        `${label}: llm_models seed failed; resolution will fall back to settings`,
      );
    },
  );

  return resolveInferenceDefaults(repo, settings).match(
    (map) => map,
    (err) => {
      logger.warn(
        { err: err.message },
        `${label}: catalog default resolution failed; using settings only`,
      );
      return {};
    },
  );
}

const matchesRole =
  (role: LlmModelRole) =>
  (r: LlmModel): boolean =>
    r.role === role || r.role === "both";

const isDefaultFor = (role: LlmModelRole) => (r: LlmModel) =>
  r.isDefault && matchesRole(role)(r);

const pickCompletionCandidate = (
  rows: readonly LlmModel[],
): LlmModel | undefined =>
  V.find(
    (r: LlmModel) => matchesRole("completion")(r) && r.toolCalling,
    rows,
  ) ?? V.find(matchesRole("completion"), rows);

const pickEmbeddingCandidate = (
  rows: readonly LlmModel[],
): LlmModel | undefined =>
  V.find((r: LlmModel) => r.role === "embedding", rows) ??
  V.find((r: LlmModel) => r.role === "both", rows);

type DefaultRole = "embedding" | "completion";

/** Model ids settings.json pins, per provider and role. */
export type ProviderPins = Partial<
  Record<LlmProvider, Partial<Record<DefaultRole, string>>>
>;

export type DefaultPick = {
  provider: LlmProvider;
  role: DefaultRole;
  modelId: string;
};

/** A provider's settings block, as far as its model pins go. */
type PinnedModels = { embeddingModel?: string; completionModel?: string };

const pinsOf = (
  models?: PinnedModels,
): Partial<Record<DefaultRole, string>> => ({
  embedding: models?.embeddingModel,
  completion: models?.completionModel,
});

/** The settings.json pins seeding should promote, so the wizard's picks apply. */
export const settingsPins = (settings: Settings): ProviderPins => {
  const { ollama, openrouter, openaiCompatible, claudeCli } =
    settings.inference;
  return {
    ollama: pinsOf(ollama),
    openrouter: pinsOf(openrouter),
    "openai-compatible": pinsOf(openaiCompatible),
    "claude-cli": pinsOf(claudeCli),
  };
};

/**
 * Pure: one (provider, role) default for each pairing that lacks one. A
 * pinned model wins when the catalog has it; otherwise the first row.
 */
export function planDefaultPicks(
  rows: readonly LlmModel[],
  pins: ProviderPins = {},
): DefaultPick[] {
  const byProvider = V.groupBy<LlmModel, LlmProvider>(
    (r) => r.provider,
    rows as LlmModel[],
  );
  const picksFor = ([provider, providerRows]: [
    LlmProvider,
    LlmModel[],
  ]): DefaultPick[] => {
    const pinned = (role: DefaultRole): LlmModel | undefined =>
      V.find(
        (r: LlmModel) =>
          r.modelId === pins[provider]?.[role] && matchesRole(role)(r),
        providerRows,
      );
    const candidates: Record<DefaultRole, () => LlmModel | undefined> = {
      completion: () =>
        pinned("completion") ?? pickCompletionCandidate(providerRows),
      embedding: () =>
        pinned("embedding") ?? pickEmbeddingCandidate(providerRows),
    };
    return (["completion", "embedding"] as const).flatMap((role) => {
      if (V.some(isDefaultFor(role), providerRows)) return [];
      const row = candidates[role]();
      return row ? [{ provider, role, modelId: row.modelId }] : [];
    });
  };
  return V.flatMap(
    picksFor,
    Object.entries(byProvider) as Array<[LlmProvider, LlmModel[]]>,
  );
}

/**
 * Walks each provider in the catalog and marks one row per role
 * (`embedding`, `completion`) as default if no default exists yet.
 * A model settings.json pins wins; otherwise the first listed row —
 * discovery returns rows sorted by model id, which gives stable picks.
 */
function promoteFirstDefaults(
  repo: LlmModelRepository,
  pins: ProviderPins,
): ResultAsync<void, Error> {
  return repo.list().andThen((rows) => {
    const picks = planDefaultPicks(rows, pins);
    return picks.length === 0
      ? okAsync(undefined)
      : ResultAsync.combine(picks.map((pick) => repo.setDefault(pick))).map(
          () => undefined,
        );
  });
}
