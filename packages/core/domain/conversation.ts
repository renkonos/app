import { z } from "zod";
import { InferenceProviderSchema } from "../llm/inference-provider";

/**
 * JSON-serializable primitive types — the safe set the SDK serializers
 * (TanStack Start, AI SDK UI message stream) accept without a custom
 * serializer registration.
 */
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | JsonValue[]
  | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/**
 * Roles a chat message can take. Mirrors the OpenAI assistant/tool message
 * shape that every provider RenkonOS targets (Ollama, OpenRouter, future
 * Anthropic) understands natively, so flat columns map 1:1 with no
 * transformation between the wire and our row schema.
 */
export const MessageRoleSchema = z.enum([
  "user",
  "assistant",
  "system",
  "tool",
]);
export type MessageRole = z.infer<typeof MessageRoleSchema>;

/**
 * Lifecycle status for a chat message. Source of truth for human-in-the-loop
 * pauses: when a mutating tool requires confirmation, the assistant message
 * is persisted with `status: "awaiting_approval"` and the loop yields until
 * `/api/chat.approve` flips it to `pending` (approved) or `rejected`.
 */
export const MessageStatusSchema = z.enum([
  "pending",
  "streaming",
  "awaiting_approval",
  "rejected",
  "completed",
  "failed",
]);
export type MessageStatus = z.infer<typeof MessageStatusSchema>;

/**
 * How a persisted tool call ended. Mirrors the AI SDK's terminal tool-part
 * states so hydration maps rather than guesses. `unresolved` covers a call
 * that never reported back (the process died) and rows written before
 * outcomes were persisted, which parse with the field absent.
 */
export const ToolCallStateSchema = z.enum([
  "completed",
  "error",
  "denied",
  "unresolved",
]);
export type ToolCallState = z.infer<typeof ToolCallStateSchema>;

/**
 * Single tool call as proposed by the assistant. Shape mirrors OpenAI's
 * `assistant.tool_calls[]` so providers can serialize/deserialize without
 * conversion. `arguments` is the structured argument object (already
 * parsed from any wire JSON), not a raw string.
 *
 * The runtime contract is "any JSON-shaped object", but we type it as
 * `JsonObject` (recursively serializable) so it crosses TanStack Start's
 * server-fn serializer boundary without a custom serializer registration.
 */
export const ToolCallSchema: z.ZodType<{
  id: string;
  name: string;
  arguments: JsonObject;
  approvalId?: string;
  state?: ToolCallState;
  output?: JsonValue;
  errorText?: string;
}> = z.object({
  id: z.string(),
  name: z.string(),
  // Tool call arguments are arbitrary JSON objects shaped by each tool's schema;
  // Zod can't express a recursive `JsonObject` without losing the structural
  // checks tools need, so we keep `z.any()` at runtime and pin the static type
  // via the cast.
  arguments: z.record(z.string(), z.any()) as unknown as z.ZodType<JsonObject>,
  /**
   * The SDK's approval correlation id, present only while a call is paused in
   * `awaiting_approval` — the rebuilt card needs an id to respond against.
   */
  approvalId: z.string().optional(),
  state: ToolCallStateSchema.optional(),
  /** Truncated at the write (`boundPersistedOutput`); a row is not a blob store. */
  output: z.any().optional() as unknown as z.ZodType<JsonValue | undefined>,
  errorText: z.string().optional(),
});
export type ToolCall = z.infer<typeof ToolCallSchema>;

/**
 * An artifact the user attached to a message ("reference this in chat").
 * Stored per-message so the chips survive a reload, and read server-side to
 * tell the agent which artifact to read via `artifact_get`. `title` is the
 * label captured at send time (for the chip); the agent resolves current
 * content by id.
 */
export const ArtifactReferenceSchema = z.object({
  artifactId: z.uuid(),
  title: z.string(),
});
export type ArtifactReference = z.infer<typeof ArtifactReferenceSchema>;

/**
 * Token accounting for a completed assistant turn, captured from the AI
 * SDK's `totalUsage` (summed across every step of a multi-step tool-call
 * loop) plus the resolved model's catalog `contextLength` at the time the
 * turn ran. `contextLength` is nullable because the catalog doesn't always
 * know it (unseeded model, settings.json pin never discovered).
 */
export const MessageUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  totalTokens: z.number().int().nonnegative().nullable(),
  contextLength: z.number().int().positive().nullable(),
});
export type MessageUsage = z.infer<typeof MessageUsageSchema>;

/**
 * Which model produced an assistant turn, captured at turn start from the
 * resolved model descriptor. A conversation can span several models (the
 * chat model switcher takes effect on the next turn), so attribution has
 * to live per-message — the settings-level "active model" only says what
 * the *next* turn will use.
 */
export const MessageModelSchema = z.object({
  provider: InferenceProviderSchema,
  modelId: z.string(),
});
export type MessageModel = z.infer<typeof MessageModelSchema>;

/** Named chat persona — null means the default general assistant. */
export const AgentModeSchema = z.enum(["eval-reviewer"]);
export type AgentMode = z.infer<typeof AgentModeSchema>;

export const ConversationSchema = z.object({
  id: z.uuid(),
  workspaceId: z.string(),
  title: z.string().nullable(),
  agentMode: AgentModeSchema.nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Conversation = z.infer<typeof ConversationSchema>;

export const MessageSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  workspaceId: z.string(),
  role: MessageRoleSchema,
  position: z.number().int().nonnegative(),
  content: z.string().default(""),
  toolCalls: z.array(ToolCallSchema).nullable().optional(),
  toolCallId: z.string().nullable().optional(),
  /** Artifacts the user attached to this message (user messages only). */
  references: z.array(ArtifactReferenceSchema).nullable().optional(),
  status: MessageStatusSchema,
  error: z.string().nullable().optional(),
  /** Token usage for a completed assistant turn (assistant messages only). */
  usage: MessageUsageSchema.nullable().optional(),
  /** Model that produced the turn (assistant messages only). */
  model: MessageModelSchema.nullable().optional(),
  /** Correlates to `query_traces.trace_id` for this turn (assistant messages only). */
  traceId: z.string().nullable().optional(),
  createdAt: z.date(),
});
export type Message = z.infer<typeof MessageSchema>;
