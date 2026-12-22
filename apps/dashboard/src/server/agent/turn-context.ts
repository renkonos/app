import { V } from "@authaz/vorpal-ts/fn";
import { isErr, type Result, tryAsync } from "@onrails/result";
import type { AgentToolServices } from "@renkonos/agent-tools";
import {
  type ArtifactReference,
  DEFAULT_WORKSPACE_TIMEZONE,
  logger,
  type Settings,
} from "@renkonos/core";
import type { QueryTraceRepository } from "@renkonos/storage";
import {
  convertMessagesToModelMessages,
  type ModelMessage,
  type Tool,
} from "@tanstack/ai";
import { readArtifactReferences } from "~/lib/message-metadata";
import { compactModelMessages } from "./context-compaction";
import { resolveContextWindow } from "./context-window";
import { EVAL_REVIEWER_SYSTEM_PROMPT } from "./eval-reviewer-prompt";
import { messageText } from "./message-text";
import type { AgentModelDescriptor } from "./model";
import { buildChatTools } from "./tools";
import { bindMcpTools } from "./tools/mcp-tools";
import { resolveTurnRow } from "./turn-approval";
import { recordCompactionTrace } from "./turn-trace";
import type {
  AgentTurnContext,
  AgentTurnDeps,
  RunAgentTurnOptions,
} from "./turn-types";

/**
 * Runs a lookup that decorates the prompt but must never be able to fail a
 * turn, degrading to `fallback` on any outcome that is not a value.
 *
 * `tryAsync` rather than a bare `matchResult`, because these have to survive
 * the repo *throwing* as well as returning an `Err` — a lookup that is only
 * ever nice-to-have shouldn't be the thing that decides whether the user gets
 * an answer.
 */
const bestEffort = <T>(
  run: () => PromiseLike<Result<T, Error>>,
  fallback: T,
  context: BestEffortContext,
): Promise<T> =>
  tryAsync(Promise.resolve().then(run))
    .andThen((result) => result)
    .match(
      (value) => value,
      (error) => {
        logger.warn(
          { err: error.message, workspaceId: context.workspaceId },
          `agent.turn: ${context.description}`,
        );
        return fallback;
      },
    );

type BestEffortContext = {
  workspaceId: string;
  /** Completes "agent.turn: …" — say what was lost and what happens instead. */
  description: string;
};

/**
 * Best-effort read of the workspace's artifact-type vocabulary. A failure
 * degrades to no listing — the agent then guesses as it did before, which is
 * worse but never fatal.
 */
const resolveWorkspaceTypes = (
  services: AgentToolServices,
  workspaceId: string,
): Promise<string[]> =>
  bestEffort(() => services.artifactRepo.distinctTypes(workspaceId), [], {
    workspaceId,
    description: "artifact type lookup failed; the agent will have to guess",
  });

/**
 * Best-effort read of the workspace's timezone. Falling back to UTC only
 * restores the old behaviour, which was to assume it.
 */
const resolveWorkspaceTimezone = (
  services: AgentToolServices,
  workspaceId: string,
): Promise<string> =>
  bestEffort(
    () =>
      services.workspaceRepo
        .findById(workspaceId)
        .map((workspace) => workspace?.timezone ?? DEFAULT_WORKSPACE_TIMEZONE),
    DEFAULT_WORKSPACE_TIMEZONE,
    {
      workspaceId,
      description: "workspace timezone lookup failed; anchoring dates in UTC",
    },
  );

/**
 * Ollama's catalog rows carry no `contextLength` (the served window is a
 * runtime setting, not a model property — see `agent.contextLength`'s
 * doc comment in `settings.ts`), so an operator who never sets that
 * override leaves compaction silently disabled: `compactModelMessages`
 * fails open on `contextLength === null` rather than erroring. That is
 * exactly the state that let an oversized prompt reach Ollama and get
 * truncated instead of compacted (#351). One line per turn is cheap
 * enough to just always emit it in that state, so it doesn't take a
 * postmortem to notice the setting is missing.
 */
function warnIfOllamaContextUnset(
  descriptor: AgentModelDescriptor | undefined,
  contextLength: number | null,
): void {
  if (descriptor?.provider === "ollama" && contextLength === null) {
    logger.warn(
      { model: descriptor.modelId },
      "agent.turn: no agent.contextLength configured for an Ollama model; " +
        "history compaction is disabled and long prompts will be silently " +
        "truncated by the runtime instead",
    );
  }
}

/**
 * Internal plus remote tools for one turn, sharing a single mutation gate so a
 * retrieval through either kind trips the post-retrieval block for both.
 */
async function buildTurnTools(
  opts: RunAgentTurnOptions,
  deps: AgentTurnDeps,
  traceId: string,
): Promise<Tool[]> {
  const { settings } = deps;
  const mutationGate = { retrievalSeen: false };
  return Object.values({
    ...buildChatTools({
      workspaceId: opts.workspaceId,
      settings,
      services: deps.toolServices,
      mutationGate,
      traceId,
    }),
    ...(await bindMcpTools({ settings, mutationGate })),
  });
}

type BuildModelMessagesInput = {
  history: ModelMessage[];
  settings: Settings;
  contextLength: number | null;
  traceId: string;
  workspaceId: string;
  queryTraceRepo?: QueryTraceRepository;
};

/**
 * Bounds the history to the model's window.
 *
 * Compaction happens here rather than at the call site so everything
 * downstream — the model call and the trace's `promptHash` — describes the
 * prompt actually sent, not the full history the client posted.
 */
type BuiltModelMessages = {
  messages: ModelMessage[];
  /** Compaction's own estimate of what was actually sent (#351). */
  promptTokenEstimate: number;
};

function buildModelMessages(
  input: BuildModelMessagesInput,
): BuiltModelMessages {
  const { settings } = input;
  const outcome = compactModelMessages(input.history, {
    contextLength: input.contextLength,
    threshold: settings.agent.compactionThreshold,
    targetRatio: settings.agent.compactionTargetRatio,
    reserveTokens: settings.agent.compactionReserveTokens,
    keepRecentToolResults: settings.agent.keepRecentToolResults,
  });
  recordCompactionTrace(input.queryTraceRepo, {
    traceId: input.traceId,
    workspaceId: input.workspaceId,
    contextLength: input.contextLength,
    outcome,
  });
  return {
    messages: outcome.messages,
    promptTokenEstimate: outcome.estimatedTokensAfter,
  };
}

const basePromptForAgentMode = (
  agentMode: string | null | undefined,
): string | undefined =>
  agentMode === "eval-reviewer" ? EVAL_REVIEWER_SYSTEM_PROMPT : undefined;

async function loadTurnSideData(
  opts: RunAgentTurnOptions,
  deps: AgentTurnDeps,
) {
  const { settings, conversationRepo, llmModelRepo, modelDescriptor } = deps;
  const [window, workspaceTypes, workspaceTimezone, conversationResult] =
    await Promise.all([
      resolveContextWindow(llmModelRepo, modelDescriptor, settings),
      resolveWorkspaceTypes(deps.toolServices, opts.workspaceId),
      resolveWorkspaceTimezone(deps.toolServices, opts.workspaceId),
      conversationRepo.findById(opts.conversationId, opts.workspaceId),
    ]);
  return {
    contextLength: window.tokens,
    workspaceTypes,
    workspaceTimezone,
    conversation: isErr(conversationResult) ? null : conversationResult.value,
  };
}

export async function prepareAgentTurnContext(
  opts: RunAgentTurnOptions,
  deps: AgentTurnDeps,
): Promise<AgentTurnContext> {
  const { settings, conversationRepo, model, modelDescriptor } = deps;
  // One query-trace id per turn (#110): shared by every tool call so
  // retrievals correlate with this turn's generation event.
  const traceId = crypto.randomUUID();
  const tools = await buildTurnTools(opts, deps, traceId);
  const history = convertMessagesToModelMessages(opts.uiMessages);
  const { contextLength, workspaceTypes, workspaceTimezone, conversation } =
    await loadTurnSideData(opts, deps);
  warnIfOllamaContextUnset(modelDescriptor, contextLength);
  const { messages, promptTokenEstimate } = buildModelMessages({
    history,
    settings,
    contextLength,
    traceId,
    workspaceId: opts.workspaceId,
    queryTraceRepo: deps.queryTraceRepo,
  });
  const userText = extractLastUserText(history);
  const row = await resolveTurnRow(conversationRepo, opts);
  const basePrompt = basePromptForAgentMode(conversation?.agentMode);

  return {
    opts,
    settings,
    conversationRepo,
    model,
    tools,
    messages,
    userText,
    references: extractLastUserReferences(history),
    workspaceTypes,
    workspaceTimezone,
    titleSeed: userText.slice(0, 60).trim(),
    row,
    contextLength,
    promptTokenEstimate,
    messageModel: modelDescriptor
      ? { provider: modelDescriptor.provider, modelId: modelDescriptor.modelId }
      : null,
    traceId,
    queryTraceRepo: deps.queryTraceRepo,
    ...(basePrompt ? { basePrompt } : {}),
  };
}

const isUserWithText = (message: ModelMessage): boolean =>
  message.role === "user" && messageText(message).trim().length > 0;

function extractLastUserText(history: ModelMessage[]): string {
  const last = V.last(isUserWithText, history);
  return last ? messageText(last).trim() : "";
}

/** Artifact references attached to the most recent user message. */
function extractLastUserReferences(
  history: ModelMessage[],
): ArtifactReference[] {
  const last = V.last((m: ModelMessage) => m.role === "user", history);
  return last ? readArtifactReferences(last) : [];
}
