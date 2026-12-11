import { match } from "@onrails/pattern";
import type {
  InferenceProviderType,
  Settings,
  Workspace,
} from "@renkonos/core";
import {
  DEFAULT_CLAUDE_CLI_MODEL,
  resolveExtractionProvider,
} from "@renkonos/inference";
import type { LlmModelRepository } from "@renkonos/storage";

/**
 * Single source of truth for "which models will this ingest use, and are they
 * actually set?" — shared by the dashboard enqueue path and the MCP/agent
 * tools so both block (rather than silently enqueue a doomed job) when a
 * model is missing.
 *
 * Strict by design: a model is "set" only if it resolves from an explicit
 * pin, the workspace default, or a marked catalog default — provider built-in
 * fallbacks do NOT count, so the user is prompted to choose.
 */
export type IngestionModelRequest = {
  embeddingModel?: string;
  embeddingProvider?: InferenceProviderType;
  extractGraph?: boolean;
};

export type ResolvedIngestionModels = {
  embeddingModel: string;
  embeddingProvider: InferenceProviderType;
  extractionModel?: string;
  extractionProvider?: InferenceProviderType;
};

/** Job-input model fields — all optional, as on the job input schema. */
export type JobModelFields = Partial<
  Pick<
    ResolvedIngestionModels,
    "embeddingModel" | "extractionModel" | "extractionProvider"
  >
>;

/**
 * The resolved models as job-input fields. Every enqueue path writes these
 * the same way, so equal requests hash (and dedupe) equally whichever
 * surface enqueued them.
 */
export const jobModelFields = ({
  embeddingModel,
  extractionModel,
  extractionProvider,
}: JobModelFields): JobModelFields => ({
  embeddingModel,
  extractionModel,
  extractionProvider,
});

/**
 * The ingest decisions resolved once at enqueue: the models/providers this
 * job will use plus the shared pipeline knobs. Enqueue writes the plan into
 * the job input; the worker reconstitutes it as `IngestCommonOptions` — no
 * stage re-resolves models mid-flight.
 */
export type IngestPlan = ResolvedIngestionModels & {
  workspaceId: string;
  extractGraph: boolean;
  chunkSize?: number;
  chunkOverlap?: number;
};

export type IngestionModelsErrorCode =
  | "embedding_model_unset"
  | "extraction_model_unset"
  | "embedding_model_provider_mismatch";

export type ResolveIngestionModelsResult =
  | { ok: true; models: ResolvedIngestionModels }
  | { ok: false; code: IngestionModelsErrorCode; message: string };

type ResolveParams = {
  llmModelRepo: LlmModelRepository;
  settings: Settings;
  workspace?: Workspace | null;
  request: IngestionModelRequest;
};

const resolveEmbeddingProvider = (
  request: IngestionModelRequest,
  workspace: Workspace | null | undefined,
  settings: Settings,
): InferenceProviderType =>
  request.embeddingProvider ??
  workspace?.embeddingProvider ??
  settings.inference.embeddingProvider ??
  settings.inference.provider;

const settingsModel = (
  settings: Settings,
  provider: InferenceProviderType,
  role: "embeddingModel" | "completionModel",
): string | undefined =>
  match(provider)
    .with("ollama", () => settings.inference.ollama?.[role])
    .with("openrouter", () => settings.inference.openrouter?.[role])
    .with(
      "openai-compatible",
      () => settings.inference.openaiCompatible?.[role],
    )
    // Mirrors ClaudeCliProvider's own fallback, so preflight agrees with the run.
    .with("claude-cli", () =>
      role === "completionModel"
        ? settings.inference.claudeCli?.completionModel ||
          DEFAULT_CLAUDE_CLI_MODEL
        : undefined,
    )
    .exhaustive();

/** A requested embedding model must belong to the resolved provider. */
async function validateRequestedEmbedding(
  llmModelRepo: LlmModelRepository,
  provider: InferenceProviderType,
  requested: string,
): Promise<{ code: IngestionModelsErrorCode; message: string } | null> {
  const sameProvider = await llmModelRepo
    .list({ provider, enabled: true })
    .match(
      (rows) => rows.some((row) => row.modelId === requested),
      () => false,
    );
  if (sameProvider) return null;

  const existsElsewhere = await llmModelRepo.list({ enabled: true }).match(
    (rows) =>
      rows.some((r) => r.modelId === requested && r.provider !== provider),
    () => false,
  );
  return existsElsewhere
    ? {
        code: "embedding_model_provider_mismatch",
        message: `Embedding model "${requested}" is not available for provider "${provider}". Pick a model from that provider or clear the override.`,
      }
    : null;
}

const catalogDefault = async (
  llmModelRepo: LlmModelRepository,
  provider: InferenceProviderType,
  role: "embedding" | "completion",
): Promise<string | undefined> =>
  llmModelRepo.getDefault(provider, role).match(
    (row) => row?.modelId ?? undefined,
    () => undefined,
  );

export async function resolveIngestionModels({
  llmModelRepo,
  settings,
  workspace,
  request,
}: ResolveParams): Promise<ResolveIngestionModelsResult> {
  // --- Embedding ---
  const embeddingProvider = resolveEmbeddingProvider(
    request,
    workspace,
    settings,
  );
  const requestedEmbedding = request.embeddingModel?.trim() || undefined;
  if (requestedEmbedding) {
    const mismatch = await validateRequestedEmbedding(
      llmModelRepo,
      embeddingProvider,
      requestedEmbedding,
    );
    if (mismatch) return { ok: false, ...mismatch };
  }
  const embeddingModel =
    requestedEmbedding ??
    workspace?.embeddingModel?.trim() ??
    (await catalogDefault(llmModelRepo, embeddingProvider, "embedding")) ??
    settingsModel(settings, embeddingProvider, "embeddingModel");
  if (!embeddingModel) {
    return {
      ok: false,
      code: "embedding_model_unset",
      message: `No embedding model is set for provider "${embeddingProvider}". Choose one in Settings → Inference, set a workspace default, or seed the model catalog before ingesting.`,
    };
  }

  // --- Extraction (only when graph extraction is requested) ---
  if (!request.extractGraph) {
    return { ok: true, models: { embeddingModel, embeddingProvider } };
  }
  const extractionProvider = resolveExtractionProvider(settings);
  const extractionModel =
    settings.inference.extraction?.model?.trim() ??
    (await catalogDefault(llmModelRepo, extractionProvider, "completion")) ??
    settingsModel(settings, extractionProvider, "completionModel");
  return !extractionModel
    ? {
        ok: false,
        code: "extraction_model_unset",
        message: `Graph extraction is enabled but no extraction model is set for provider "${extractionProvider}". Set an extraction model in Settings → Inference (or seed the catalog), or turn off extraction, before ingesting.`,
      }
    : {
        ok: true,
        models: {
          embeddingModel,
          embeddingProvider,
          extractionModel,
          extractionProvider,
        },
      };
}
