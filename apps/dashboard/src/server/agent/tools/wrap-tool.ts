import { match } from "@onrails/result";
import type {
  AgentToolServices,
  MutationGate,
  SharedTool,
  ToolCtx,
} from "@renkonos/agent-tools";
import {
  assertMutationAllowed,
  markUntrustedContentSeen,
} from "@renkonos/agent-tools";
import { logger, type Settings, withTimeoutSignal } from "@renkonos/core";
import type { Tool } from "@tanstack/ai";
import { modelFacingInputSchema } from "./model-facing-schema";

export type ToolWrapperContext = {
  workspaceId: string;
  settings: Settings;
  services: AgentToolServices;
  /** Per-turn backstop against retrieval-driven prompt injection. */
  mutationGate: MutationGate;
  /**
   * Per-turn query-trace id (#110). Shared by every tool call in the turn so
   * retrievals correlate with the turn's generation event. Falls back to the
   * per-call `toolCallId` when absent (e.g. tests).
   */
  traceId?: string;
};

/** The parts of TanStack AI's tool context we use; the Claude bridge sends no call id. */
type ToolCallContext = {
  abortSignal?: AbortSignal;
  toolCallId?: string;
};

/**
 * Checks a successful output against the tool's declared `output` schema.
 *
 * Warn-and-pass rather than throw: the point is to surface schema drift (a
 * repo shape change the tool's contract didn't follow) in logs and tests
 * without inventing a new runtime failure mode for tools that work today. The
 * raw value is returned either way — never the parsed one, so Zod's unknown-key
 * stripping can't quietly remove a field the model was relying on.
 *
 * Note this cannot be delegated to the tool's `outputSchema`: TanStack AI fails
 * the call when the output does not match it.
 */
function validateToolOutput(shared: SharedTool, output: unknown): unknown {
  const parsed = shared.output.safeParse(output);
  if (!parsed.success) {
    logger.warn(
      { tool: shared.name, issues: parsed.error.issues },
      "agent.tool: output failed its declared schema (passing through unvalidated)",
    );
  }
  return output;
}

/**
 * Inlines the examples into the description: no provider we support has an
 * examples field on the wire, so the model would never see them otherwise.
 */
const describeTool = (shared: SharedTool): string =>
  shared.inputExamples?.length
    ? [
        `${shared.description}\n\nInput Examples:`,
        ...shared.inputExamples.map((example) => JSON.stringify(example)),
      ].join("\n")
    : shared.description;

/**
 * Adapts a shared executor into a TanStack AI server tool.
 *
 * Errors from the executor are re-thrown so the engine reports a tool result
 * with an error state rather than a structured `{ ok: false }` envelope (which
 * would force the model to learn an idiosyncratic error shape).
 *
 * `needsApproval` is set only for mutating shared tools; the toggle comes from
 * `settings.agent.confirmMutations`. When that's false, mutating tools execute
 * immediately, matching the legacy MCP behavior.
 */
export function wrapSharedTool(
  shared: SharedTool,
  ctx: ToolWrapperContext,
): Tool {
  const { settings, services, workspaceId, mutationGate, traceId } = ctx;

  return {
    name: shared.name,
    description: describeTool(shared),
    inputSchema: modelFacingInputSchema(shared.name, shared.input),
    execute: async (args: unknown, call?: ToolCallContext) => {
      // The model-facing schema is pruned for token cost, so the Zod schema —
      // the real contract — is enforced here rather than by the engine.
      const parsed = shared.input.safeParse(args);
      if (!parsed.success) {
        throw new Error(
          `${shared.name}: invalid input — ${parsed.error.issues
            .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
            .join("; ")}`,
        );
      }
      assertMutationAllowed({
        toolName: shared.name,
        mutating: shared.mutating,
        blockAfterRetrieval: settings.agent.blockMutationsAfterRetrieval,
        gate: mutationGate,
      });
      const toolCtx: ToolCtx = {
        workspaceId,
        // A hung executor otherwise pins the turn open: the engine waits on
        // `execute` and the row stays `streaming`. Only *stops* an executor
        // that honours the signal; one that ignores it still frees the turn,
        // but its orphaned work runs on in the background.
        signal: withTimeoutSignal(
          call?.abortSignal,
          shared.timeoutMs ?? settings.agent.toolTimeoutMs,
        ),
        traceId: traceId ?? call?.toolCallId,
      };
      const result = await shared.execute(
        parsed.data as never,
        services,
        toolCtx,
      );
      return match(
        result,
        (output) => {
          // A read only counts as retrieval once it has actually returned
          // content, so a failed or blocked call can't arm the gate.
          if (!shared.writes) markUntrustedContentSeen(mutationGate);
          return validateToolOutput(shared, output);
        },
        (err) => {
          throw err;
        },
      );
    },
    needsApproval: shared.mutating && settings.agent.confirmMutations,
  };
}
