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
import { type Tool, tool } from "ai";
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
type WrappedToolExecuteOptions = {
  abortSignal?: AbortSignal;
  toolCallId: string;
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
 * Note this cannot be delegated to the SDK's `outputSchema`: in ai@7 that field
 * is only consulted by `validateUIMessages` on *inbound* history, never on the
 * result of `execute`.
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
 * Adapts a shared executor into the AI SDK's `tool()` shape.
 *
 * Errors from the executor are re-thrown so the SDK emits a
 * `tool-output-error` part rather than wrapping a structured `{ ok: false }`
 * envelope (which would force the model to learn an idiosyncratic error
 * shape on top of what the SDK already provides).
 *
 * `needsApproval` is populated only for mutating shared tools; the toggle
 * comes from `settings.agent.confirmMutations`. When that's false, mutating
 * tools execute immediately, matching the legacy MCP behavior.
 *
 * Note on typing: the AI SDK's `tool()` overloads infer input/output from
 * static literals. Our shared registry uses generic `SharedTool` so the
 * structural inference loses the bridge. We intentionally widen to
 * `Tool<unknown, unknown>` here — the Zod schemas still validate input at
 * runtime, and the executor is responsibility-typed inside its own module.
 */
export function wrapSharedTool(
  shared: SharedTool,
  ctx: ToolWrapperContext,
): Tool {
  const { settings, services, workspaceId, mutationGate, traceId } = ctx;

  const config = {
    description: shared.description,
    inputSchema: modelFacingInputSchema(shared.name, shared.input),
    // Providers with no native examples field get these inlined into the
    // description by `addToolInputExamplesMiddleware` (see `model.ts`).
    ...(shared.inputExamples?.length
      ? { inputExamples: shared.inputExamples.map((input) => ({ input })) }
      : {}),
    execute: async (args: unknown, opts: WrappedToolExecuteOptions) => {
      // The model-facing schema is pruned for token cost, so the Zod schema —
      // the real contract — is enforced here rather than by the SDK.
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
        // A hung executor otherwise pins the turn open: the SDK waits on
        // `execute` and the row stays `streaming`. Only *stops* an executor
        // that honours the signal; one that ignores it still frees the turn,
        // but its orphaned work runs on in the background.
        signal: withTimeoutSignal(
          opts.abortSignal,
          shared.timeoutMs ?? settings.agent.toolTimeoutMs,
        ),
        traceId: traceId ?? opts.toolCallId,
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
    ...(shared.mutating
      ? { needsApproval: () => settings.agent.confirmMutations }
      : {}),
  };

  // Single widening cast (see the typing note above): the generic
  // `SharedTool` bridge can't satisfy `tool()`'s literal-inference
  // overloads structurally.
  return tool(config as unknown as Parameters<typeof tool>[0]);
}
