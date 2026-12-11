import {
  err,
  isErr,
  map,
  match as matchResult,
  ok,
  ResultAsync,
  unwrapOr,
} from "@onrails/result";
import { logger, type Settings } from "@renkonos/core";
import type { LlmModelRepository } from "@renkonos/storage";
import { isStepCount, smoothStream, streamText, type ToolSet } from "ai";
import {
  type AgentCatalogDefault,
  type AgentModelError,
  resolveAgentModel,
  resolveAgentModelDescriptor,
  resolveCompletionProvider,
} from "./model";
import { getDashboardServices } from "./services";
import { composeAgentSystem } from "./system-prompt-compose";
import type { PartialTurn } from "./turn-accumulator";
import {
  type ApprovalTransformContext,
  makeApprovalPersistenceTransform,
} from "./turn-approval";
import { prepareAgentTurnContext } from "./turn-context";
import { makeTurnSettler } from "./turn-outcome";
import { persistAgentTurnStart } from "./turn-persistence";
import type {
  AgentTurnContext,
  AgentTurnDeps,
  AgentTurnError,
  RunAgentTurnOptions,
} from "./turn-types";

export type { TurnOutcome } from "./turn-outcome";
export { TURN_CANCELED_ERROR, toMessageUsage } from "./turn-outcome";
/**
 * `turn.ts` is the module's entry point: `runAgentTurn` plus the surface the
 * route, the eval driver and the specs consume. The pieces live in siblings —
 * `turn-types`, `turn-context`, `turn-outcome`, `turn-approval`,
 * `turn-accumulator`, `turn-trace` — and are re-exported here so callers keep
 * a single import site.
 */
export type {
  AgentTurnContext,
  AgentTurnDeps,
  AgentTurnError,
  RunAgentTurnOptions,
  TurnNotPersistedError,
  TurnRow,
} from "./turn-types";

/**
 * The turn's stream transforms, in applied order.
 *
 * Order is load-bearing: the accumulator runs first so it sees the raw deltas,
 * then `smoothStream` re-chunks purely for display. Smoothing first would hold
 * the trailing partial word in its buffer, and a turn cancelled mid-word would
 * persist less than the model had produced (pinned by the abort spec).
 * Smoothing earns its place because local models emit text in uneven bursts —
 * a whole sentence, then a stall — which reads as jank in the composer.
 */
const turnStreamTransforms = (
  ctx: ApprovalTransformContext,
  smooth: boolean,
) => [
  makeApprovalPersistenceTransform(ctx),
  // Cloud streams are even; word smoothing there only caps display at 10ms/word.
  ...(smooth ? [smoothStream<ToolSet>({ chunking: "word" })] : []),
];

// openai-compatible may be a local server (LM Studio, llama.cpp), so only OpenRouter skips it.
const needsSmoothing = (ctx: AgentTurnContext) =>
  ctx.messageModel?.provider !== "openrouter";

const turnSystemPrompt = (ctx: AgentTurnContext) =>
  composeAgentSystem({
    workspaceTypes: ctx.workspaceTypes,
    timezone: ctx.workspaceTimezone,
    references: ctx.references,
    provider: ctx.messageModel?.provider,
    ...(ctx.basePrompt ? { basePrompt: ctx.basePrompt } : {}),
  });

function startAgentTurnStream(ctx: AgentTurnContext) {
  const { opts, settings, model, tools, messages } = ctx;
  const partial: PartialTurn = {
    text: "",
    toolCalls: [],
    citationTargets: new Set(),
  };
  const settle = makeTurnSettler(ctx, partial);
  return streamText({
    model,
    system: turnSystemPrompt(ctx),
    messages,
    tools,
    stopWhen: isStepCount(settings.agent.maxIterations),
    // Force the last allowed step to answer in text instead of calling a
    // tool, so hitting the iteration cap never truncates the turn on a
    // bare tool-call/tool-result pair with no synthesis for the user.
    // `activeTools: []` strips tools from the request entirely because
    // Ollama's /api/chat silently ignores `tool_choice`, letting
    // tool-happy models burn the final step on another call.
    prepareStep: ({ stepNumber }) =>
      settings.agent.maxIterations > 1 &&
      stepNumber === settings.agent.maxIterations - 1
        ? { toolChoice: "none" as const, activeTools: [] }
        : undefined,
    abortSignal: opts.signal,
    experimental_transform: turnStreamTransforms(
      { partial, settle },
      needsSmoothing(ctx),
    ),
    onFinish: (event) => settle({ kind: "finished", event }),
    onError: ({ error }) => settle({ kind: "errored", error }),
    // Without this the row stays `streaming` forever on cancellation: the SDK
    // calls neither `onFinish` nor `onError` when the abort signal fires, and
    // the client-side hydrator drops empty streaming placeholders — so the
    // partial answer silently disappears on the next reload.
    onAbort: () => settle({ kind: "aborted" }),
  });
}

/**
 * Runs a single chat turn for the agentic RAG loop.
 *
 * What this function owns:
 *  - Loading settings + composing the tool set (with the configured
 *    `needsApproval` policy applied to mutating tools).
 *  - Invoking `streamText` with the iteration cap (`stopWhen`) and the
 *    request's abort signal.
 *  - Persisting boundary states: `onFinish` (success) and `onError`
 *    (failure) — never per token.
 *
 * What this function does NOT own:
 *  - Producing the HTTP response: the caller unwraps the Result and
 *    invokes `toUIMessageStreamResponse()` on the Ok value (the Err
 *    carries a structured `AgentModelError` for a JSON error envelope).
 *  - Approval mediation: the AI SDK pauses on `needsApproval` tools and
 *    surfaces them to the client as `tool-approval-request` parts; the
 *    client resumes via `addToolApprovalResponse` which posts a fresh
 *    request whose messages array carries the approval. We persist
 *    `awaiting_approval` to `messages.status` separately for durability so
 *    a refresh can rebuild the approval card.
 *
 * Return type is inferred (Result of `{ stream, model }`) so the UI message
 * stream generics flow through to `stream.toUIMessageStreamResponse()`
 * callers. Avoid widening the stream to `StreamTextResult<ToolSet, ...>` —
 * that loses the tool-name discrimination the SDK uses to type stream parts.
 * `model` rides along so the route can attach per-message model attribution
 * as stream metadata.
 */
export async function runAgentTurn(
  opts: RunAgentTurnOptions,
  deps?: AgentTurnDeps,
) {
  const resolved = deps
    ? ok<AgentTurnDeps, AgentModelError>(deps)
    : await resolveAgentTurnDeps();
  if (isErr(resolved)) return err<never, AgentTurnError>(resolved.error);
  const ctx = await prepareAgentTurnContext(opts, resolved.value);
  // Nothing streams until the row the stream finalizes into exists.
  const persisted = await persistAgentTurnStart(ctx);
  return isErr(persisted)
    ? err<never, AgentTurnError>(persisted.error)
    : ok({ stream: startAgentTurnStream(ctx), model: ctx.messageModel });
}

/**
 * Production-only dependency resolution: cached service graph + best-effort
 * catalog default + SDK model adapter. Tests bypass this entirely by
 * passing a full `AgentTurnDeps` bundle to `runAgentTurn`. Infra defects
 * (service-graph init failure) still reject/throw — only the expected
 * "no completion model" state travels the error track.
 */
function resolveAgentTurnDeps(): ResultAsync<AgentTurnDeps, AgentModelError> {
  return ResultAsync.defer(async () => {
    const services = await getDashboardServices();
    const catalogDefault = await fetchAgentCatalogDefault(
      services.llmModelRepo,
      services.settings,
    );
    const descriptor = resolveAgentModelDescriptor(
      services.settings,
      catalogDefault,
    );
    return map(
      resolveAgentModel(services.settings, catalogDefault),
      (model): AgentTurnDeps => ({
        settings: services.settings,
        toolServices: services.toolServices,
        conversationRepo: services.conversationRepo,
        model,
        llmModelRepo: services.llmModelRepo,
        queryTraceRepo: services.queryTraceRepo,
        modelDescriptor: unwrapOr(descriptor, undefined),
      }),
    );
  });
}

/**
 * Best-effort fetch of the catalog default for the active completion
 * provider. Failure is non-fatal: `resolveAgentModel` will fall back to
 * settings.json pins, and only error when neither is configured.
 */
async function fetchAgentCatalogDefault(
  llmModelRepo: LlmModelRepository,
  settings: Settings,
): Promise<AgentCatalogDefault | undefined> {
  const provider = resolveCompletionProvider(settings);
  const result = await llmModelRepo.getDefault(provider, "completion");
  return matchResult(
    result,
    (row) =>
      row
        ? {
            provider: row.provider,
            modelId: row.modelId,
            toolCalling: row.toolCalling,
          }
        : undefined,
    (error) => {
      logger.warn(
        { err: error.message },
        "agent.turn: catalog default lookup failed; falling back to settings",
      );
      return undefined;
    },
  );
}
