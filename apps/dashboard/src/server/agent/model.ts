import { createOpenAI } from "@ai-sdk/openai";
import { match } from "@onrails/pattern";
import { err, flatMap, isErr, map, ok, type Result } from "@onrails/result";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import {
  type InferenceProviderType,
  type LlmModel,
  logger,
  type Settings,
} from "@renkonos/core";
import {
  addToolInputExamplesMiddleware,
  type LanguageModel,
  wrapLanguageModel,
} from "ai";
import { createOllama } from "ollama-ai-provider-v2";

/**
 * Optional catalog row pre-fetched by the caller. Used to resolve the
 * model id when neither `agent.completionModel` nor
 * `inference.<provider>.completionModel` is pinned, and to surface the
 * persisted `toolCalling` flag in the descriptor (replacing the old
 * hardcoded `KNOWN_BAD_TOOL_CALLING_MODELS` set).
 */
export type AgentCatalogDefault = Pick<
  LlmModel,
  "provider" | "modelId" | "toolCalling"
>;

/**
 * Expected, settings-driven failure: no completion model could be
 * resolved for the active provider. Structured (not thrown) so routes
 * can map it to a 4xx/503 JSON envelope instead of an opaque 500.
 */
export type AgentModelError = {
  kind: "no_completion_model" | "unsupported_provider";
  provider: InferenceProviderType;
  message: string;
};

/**
 * Completion-provider precedence shared by the agent module: an explicit
 * `inference.completionProvider` wins, otherwise the global
 * `inference.provider`. Matches `createInferenceProvider` in
 * `packages/inference`.
 */
export const resolveCompletionProvider = (
  settings: Settings,
): InferenceProviderType =>
  settings.inference.completionProvider ?? settings.inference.provider;

function resolveModelId(
  settings: Settings,
  provider: InferenceProviderType,
  catalogDefault?: AgentCatalogDefault,
): Result<string, AgentModelError> {
  if (settings.agent.completionModel) return ok(settings.agent.completionModel);
  const settingsPin = match(provider)
    .with("ollama", () => settings.inference.ollama?.completionModel)
    .with("openrouter", () => settings.inference.openrouter?.completionModel)
    .with(
      "openai-compatible",
      () => settings.inference.openaiCompatible?.completionModel,
    )
    .with("claude-cli", () => settings.inference.claudeCli?.completionModel)
    .exhaustive();
  if (settingsPin) return ok(settingsPin);
  if (catalogDefault && catalogDefault.provider === provider) {
    return ok(catalogDefault.modelId);
  }
  return err({
    kind: "no_completion_model",
    provider,
    message:
      `agent: no completion model resolved for provider "${provider}". ` +
      `Pin one in settings.agent.completionModel / settings.inference.${provider}.completionModel ` +
      "or seed the llm_models catalog with a default for this provider.",
  });
}

export type AgentModelDescriptor = {
  provider: InferenceProviderType;
  modelId: string;
  /**
   * Mirrored from the catalog row when one resolves the id. Defaults
   * to `true` when the id came from a settings.json pin and we have no
   * catalog signal — opt-in pessimism would block users who pinned a
   * tool-calling-capable model the catalog hasn't seen yet.
   */
  knownBadToolCalling: boolean;
};

/**
 * Pure resolution of provider + model id from settings (and optional
 * catalog row), without instantiating an SDK adapter. Safe to call
 * from any server context (server fns, loaders, boot diagnostics) when
 * you only need the descriptor — e.g. surfacing
 * "RenkonOS · qwen2.5:7b · ollama" in the chat composer.
 */
export function resolveAgentModelDescriptor(
  settings: Settings,
  catalogDefault?: AgentCatalogDefault,
): Result<AgentModelDescriptor, AgentModelError> {
  const provider = resolveCompletionProvider(settings);
  return map(resolveModelId(settings, provider, catalogDefault), (modelId) => {
    const matchesCatalog =
      catalogDefault?.provider === provider &&
      catalogDefault.modelId === modelId;
    return {
      provider,
      modelId,
      knownBadToolCalling: matchesCatalog ? !catalogDefault.toolCalling : false,
    };
  });
}

/**
 * Throwing wrapper kept for call sites outside the agent module
 * (`~/server/services/settings.ts`) that still rely on exception flow.
 * New code should prefer `resolveAgentModelDescriptor`.
 */
export function getAgentModelDescriptor(
  settings: Settings,
  catalogDefault?: AgentCatalogDefault,
): AgentModelDescriptor {
  const result = resolveAgentModelDescriptor(settings, catalogDefault);
  if (isErr(result)) throw new Error(result.error.message);
  return result.value;
}

/**
 * Resolves a Vercel AI SDK `LanguageModelV2` for the chat agent based
 * on settings + the catalog default for the resolved provider.
 *
 * Provider precedence (matches `createInferenceProvider` in
 * `packages/inference`):
 *   1. `inference.completionProvider` if set, else `inference.provider`.
 *
 * Model precedence:
 *   1. `agent.completionModel` if set (explicit agent override).
 *   2. `inference.<provider>.completionModel` if set.
 *   3. `catalogDefault.modelId` (from the `llm_models` row marked
 *      `is_default` for this provider).
 *   4. `Err<AgentModelError>` — caller must seed the catalog or pin a
 *      model; routes surface this as a structured JSON error.
 *
 * Note: this returns the SDK adapter, NOT our `InferenceProvider`. The
 * latter stays in use for embeddings + non-streaming extraction; the
 * agent loop talks to the SDK directly so we get streaming, fragmented
 * tool-call assembly, and `AbortSignal` propagation for free.
 */
export const resolveAgentModel = (
  settings: Settings,
  catalogDefault?: AgentCatalogDefault,
): Result<LanguageModel, AgentModelError> =>
  flatMap(resolveAgentModelDescriptor(settings, catalogDefault), (descriptor) =>
    map(sdkModelFor(settings, descriptor), (model) => {
      if (descriptor.knownBadToolCalling) {
        logger.warn(
          { provider: descriptor.provider, model: descriptor.modelId },
          "agent.completionModel is flagged tool_calling=false in the catalog; " +
            "expect degraded tool-use behavior.",
        );
      }
      return withToolInputExamples(model);
    }),
  );

type SdkModel = Exclude<LanguageModel, string>;

/**
 * SDK adapter for the resolved provider. `claude-cli` has none: the agent
 * loop needs streaming tool calls, which `claude -p` cannot provide.
 */
const sdkModelFor = (
  settings: Settings,
  { provider, modelId }: AgentModelDescriptor,
): Result<SdkModel, AgentModelError> =>
  match(provider)
    .returnType<Result<SdkModel, AgentModelError>>()
    .with("ollama", () => {
      const baseURL = `${settings.inference.ollama?.host ?? settings.ollamaHost}/api`;
      return ok(createOllama({ baseURL })(modelId));
    })
    .with("openrouter", () => {
      const apiKey =
        settings.inference.openrouter?.apiKey ?? settings.apiKey ?? "";
      if (!apiKey) {
        logger.warn(
          "OpenRouter selected for agent but no API key configured; expect 401s on tool calls.",
        );
      }
      return ok(
        createOpenRouter({ apiKey })(modelId, {
          ...anthropicCacheControl(modelId),
        }),
      );
    })
    .with("openai-compatible", () => {
      const baseURL =
        settings.inference.openaiCompatible?.baseUrl ??
        "http://localhost:8000/v1";
      const apiKey = settings.inference.openaiCompatible?.apiKey ?? "";
      return ok(createOpenAI({ apiKey, baseURL })(modelId));
    })
    .with("claude-cli", () =>
      err({
        kind: "unsupported_provider",
        provider,
        message:
          "agent: the claude-cli provider cannot run the chat agent (no tool " +
          "calling). Set inference.completionProvider to another provider.",
      }),
    )
    .exhaustive();

/**
 * Opts an OpenRouter-hosted Anthropic model into automatic prompt caching.
 *
 * Worth it because the expensive prefix of every turn is stable within a
 * conversation: the composed system prompt plus the full tool schemas, resent
 * on each of up to `agent.maxIterations` steps.
 *
 * Gated on the `anthropic/` id prefix rather than set unconditionally —
 * `cache_control` is a top-level body field that only Anthropic models honour,
 * and there's no reason to send an ignored directive to every other upstream.
 */
export const anthropicCacheControl = (
  modelId: string,
): { cache_control?: { type: "ephemeral" } } =>
  modelId.startsWith("anthropic/")
    ? { cache_control: { type: "ephemeral" } }
    : {};

/**
 * Inlines each tool's `inputExamples` into its description.
 *
 * Applied to every provider we support: none of them carry an examples field
 * on the wire (Ollama's `/api/chat` tool format, and the OpenAI function
 * schema that OpenRouter and openai-compatible both speak, have no slot for
 * it), so without this the examples are dropped in the provider adapter and
 * the model never sees them.
 */
const withToolInputExamples = (
  // `LanguageModel` also admits a bare model-id string, which has nothing to
  // wrap; every branch above hands us a constructed adapter.
  model: Exclude<LanguageModel, string>,
): LanguageModel =>
  wrapLanguageModel({
    model,
    middleware: addToolInputExamplesMiddleware(),
  });
