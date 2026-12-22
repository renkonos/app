import { sharedTools } from "@renkonos/agent-tools";
import type { Tool } from "@tanstack/ai";
import { CHAT_TOOL_NAMES, type ChatToolName } from "../tool-name";
import { type ToolWrapperContext, wrapSharedTool } from "./wrap-tool";

/**
 * Builds the dashboard agent's tool registry for a given turn.
 *
 * `CHAT_TOOL_NAMES` is the surface the agent *may* have; `settings.agent
 * .disabledTools` is what an operator has switched off in Settings → Agent
 * Tools. Filtering happens here rather than in the prompt because a tool the
 * model can't see is a tool it can't call — a prompt instruction not to use
 * one is a request, not a control.
 *
 * The full record is built first so the compile-time parity check survives:
 *   1. Adding a tool to `CHAT_TOOL_NAMES` without registering its shared
 *      executor is a typecheck error (`sharedTools[name]` won't resolve).
 *   2. The reverse — registering a shared tool we don't expose here — is
 *      benign: the model just doesn't see it.
 */
export function buildChatTools(
  ctx: ToolWrapperContext,
): Partial<Record<ChatToolName, Tool>> {
  const disabled = new Set<string>(ctx.settings.agent.disabledTools);
  const entries = CHAT_TOOL_NAMES.filter((name) => !disabled.has(name)).map(
    (name) => [name, wrapSharedTool(sharedTools[name], ctx)] as const,
  );
  return Object.fromEntries(entries) as Partial<Record<ChatToolName, Tool>>;
}

export type { ToolWrapperContext };
