import type { AgentToolServices } from "@renkonos/agent-tools";
import type {
  ArtifactReference,
  MessageModel,
  Settings,
  ToolCall,
} from "@renkonos/core";
import type {
  ConversationRepository,
  LlmModelRepository,
  QueryTraceRepository,
} from "@renkonos/storage";
import type {
  ModelMessage,
  RunAgentResumeItem,
  Tool,
  UIMessage,
} from "@tanstack/ai";
import type {
  AgentModel,
  AgentModelDescriptor,
  AgentModelError,
} from "./model";

export type RunAgentTurnOptions = {
  conversationId: string;
  workspaceId: string;
  /** The history as posted; the client may mix in plain model messages. */
  uiMessages: Array<UIMessage | ModelMessage>;
  /** The user's answers to the approvals that paused the previous run. */
  resume?: RunAgentResumeItem[];
  runId?: string;
  parentRunId?: string;
  signal?: AbortSignal;
};

/**
 * Complete dependency bundle for one agent turn. Production resolves it
 * via `resolveAgentTurnDeps()` (cached service graph + catalog lookup +
 * model adapter); tests construct the whole bundle with a scripted
 * adapter and stub repos/services so no Postgres or live
 * LLM is touched. All fields are required — there is no partial-merge
 * seam.
 */
export type AgentTurnDeps = {
  settings: Settings;
  toolServices: AgentToolServices;
  conversationRepo: ConversationRepository;
  model: AgentModel;
  llmModelRepo: LlmModelRepository;
  /**
   * Sink for per-query traces (#110). Optional so tests can omit it; when
   * absent the turn records no generation trace.
   */
  queryTraceRepo?: QueryTraceRepository;
  /**
   * Provider/model id the `model` adapter above was built from, so the turn
   * can look up the catalog row's `contextLength` for the model that runs. Optional so tests
   * that don't care about context-budget usage can omit it.
   */
  modelDescriptor?: AgentModelDescriptor;
};

/**
 * The assistant row could not be persisted, so there is nothing for the
 * stream to finalize into. Structured like `AgentModelError` (tagged `kind`
 * + operator-readable `message`) so the route maps it the same way.
 */
export type TurnNotPersistedError = {
  kind: "turn_not_persisted";
  message: string;
};

/**
 * Everything `runAgentTurn` can refuse on before a single token is streamed.
 */
export type AgentTurnError = AgentModelError | TurnNotPersistedError;

/**
 * Where the assistant row this turn finalizes into came from.
 *
 * An approval resume is the client re-POSTing the same messages array with
 * the user's answers in `resume`, so on any `resume-*` the user
 * message and the title seed already landed on the original turn and must not
 * be written again. The two resume cases then differ only in whether the
 * paused row was still there to adopt: `findResumedAssistantRow` is
 * best-effort, and a lookup miss legitimately falls back to a fresh
 * placeholder.
 *
 * Previously a pair of booleans, which made the fourth combination — "not a
 * resume, but reusing a row" — representable and meaningless.
 */
export type TurnRow =
  | { kind: "fresh"; id: string }
  | { kind: "resume-adopted"; id: string; toolCalls: ToolCall[] }
  | { kind: "resume-orphaned"; id: string };

/** A resume must not re-append the user message or re-seed the title. */
export const isResume = (row: TurnRow): boolean => row.kind !== "fresh";

export type AgentTurnContext = {
  opts: RunAgentTurnOptions;
  settings: Settings;
  conversationRepo: ConversationRepository;
  model: AgentModel;
  tools: Tool[];
  messages: ModelMessage[];
  /** Text of the last user message; "" when the turn carries none. */
  userText: string;
  /** Artifacts the user attached to the latest message (empty when none). */
  references: ArtifactReference[];
  /** Distinct artifact types in this workspace; empty when unknown or none. */
  workspaceTypes: string[];
  /** Workspace zone the date anchor and artifact buckets share (#254). */
  workspaceTimezone: string;
  /**
   * Truncate-60 seed convention shared by `maybeSeedTitle` and
   * `maybeRegenerateTitle` — computed once here so the two never drift.
   */
  titleSeed: string;
  /** Where this turn's assistant row comes from. See {@link TurnRow}. */
  row: TurnRow;
  /** Catalog `contextLength` for `model`, or `null` when unknown/unseeded. */
  contextLength: number | null;
  /**
   * Compaction's own pre-send estimate of this turn's prompt size (#351).
   * Kept separate from `usage.inputTokens` because a provider's own token
   * count is useless for detecting overflow once prefix caching is in play —
   * Ollama reported 41 cached prompt tokens for a request that actually
   * carried 32,766, the exact case this field exists to catch.
   */
  promptTokenEstimate: number;
  /**
   * Provider + model id this turn actually calls, persisted on the assistant
   * row and streamed as message metadata so each answer stays attributed to
   * its model even after the active model is switched mid-conversation.
   * `null` when the deps bundle carried no descriptor (some tests).
   */
  messageModel: MessageModel | null;
  /** Per-query trace id (#110); correlates this turn's retrievals + generation. */
  traceId: string;
  queryTraceRepo?: QueryTraceRepository;
  /**
   * Optional specialist system prompt (e.g. eval-reviewer). When set,
   * `composeAgentSystem` uses it instead of `CHAT_SYSTEM_PROMPT`.
   */
  basePrompt?: string;
};
