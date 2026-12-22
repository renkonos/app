import { match } from "@onrails/pattern";
import { err, isErr, map, ok, type Result } from "@onrails/result";
import {
  type InferenceProviderType,
  type LlmModel,
  logger,
  type Settings,
} from "@renkonos/core";
import { DEFAULT_CLAUDE_CLI_MODEL } from "@renkonos/inference";
import type {
  AnyChatMiddleware,
  AnyTextAdapter,
  DebugOption,
} from "@tanstack/ai";
import { createOllamaChat } from "@tanstack/ai-ollama";
import { openaiCompatibleText } from "@tanstack/ai-openai/compatible";
import { createOpenRouterText } from "@tanstack/ai-openrouter";
import { claudeAgentModel } from "./claude-model";

/**
 * What `chat()` needs to reach the resolved model. The middleware belongs to
 * the model, not to the turn: every call on it needs both, the title included.
 */
export type AgentModel = {
  adapter: AnyTextAdapter;
  middleware?: AnyChatMiddleware[];
  debug?: DebugOption;
};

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
  kind: "no_completion_model";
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
  // The CLI serves this alias on every plan, so no pin or seeded row is needed.
  if (provider === "claude-cli") return ok(DEFAULT_CLAUDE_CLI_MODEL);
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
 * Resolves the TanStack AI adapter for the chat agent based on settings + the
 * catalog default for the resolved provider.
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
 * Note: this returns the chat adapter, NOT our `InferenceProvider`. The
 * latter stays in use for embeddings + non-streaming extraction; the
 * agent loop talks to TanStack AI directly so we get streaming, fragmented
 * tool-call assembly, and `AbortSignal` propagation for free.
 */
export const resolveAgentModel = (
  settings: Settings,
  catalogDefault?: AgentCatalogDefault,
): Result<AgentModel, AgentModelError> =>
  map(resolveAgentModelDescriptor(settings, catalogDefault), (descriptor) => {
    if (descriptor.knownBadToolCalling) {
      logger.warn(
        { provider: descriptor.provider, model: descriptor.modelId },
        "agent.completionModel is flagged tool_calling=false in the catalog; " +
          "expect degraded tool-use behavior.",
      );
    }
    return modelFor(settings, descriptor);
  });

/**
 * The adapter for the resolved provider. Prompt caching needs nothing here:
 * `chat()` marks the prompt of `anthropic/*` models on OpenRouter itself.
 */
const modelFor = (
  settings: Settings,
  { provider, modelId }: AgentModelDescriptor,
): AgentModel =>
  match(provider)
    .returnType<AgentModel>()
    .with("ollama", () => ({
      adapter: createOllamaChat(
        modelId,
        settings.inference.ollama?.host ?? settings.ollamaHost,
      ),
    }))
    .with("openrouter", () => {
      const apiKey =
        settings.inference.openrouter?.apiKey ?? settings.apiKey ?? "";
      if (!apiKey) {
        logger.warn(
          "OpenRouter selected for agent but no API key configured; expect 401s on tool calls.",
        );
      }
      // The id is free text from settings; the adapter's type lists known ids.
      return {
        adapter: createOpenRouterText(
          modelId as Parameters<typeof createOpenRouterText>[0],
          apiKey,
        ),
      };
    })
    .with("openai-compatible", () => ({
      adapter: openaiCompatibleText(modelId, {
        baseURL:
          settings.inference.openaiCompatible?.baseUrl ??
          "http://localhost:8000/v1",
        // Local servers need no key, but the client refuses an empty one.
        apiKey: settings.inference.openaiCompatible?.apiKey || "none",
      }),
    }))
    .with("claude-cli", () => claudeAgentModel(settings, modelId))
    .exhaustive();
