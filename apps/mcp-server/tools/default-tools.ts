import type {
  CallToolResult,
  ToolAnnotations,
} from "@modelcontextprotocol/server";
import { match, type ResultAsync } from "@onrails/result";
import {
  type AgentToolServices,
  type SharedTool,
  sharedTools,
  TOOL_NAMES,
  type ToolName,
} from "@renkonos/agent-tools";
import { logger, toLoggableError } from "@renkonos/core";
import { z } from "zod";
import { structuredToolResult, toolError } from "../tool-result.js";
import type { McpToolCallExtra, RegisterToolFn } from "../types.js";

export interface DefaultToolsContext {
  registerTool: RegisterToolFn;
  services: AgentToolServices;
}

/**
 * Maps a shared tool's intent onto standard MCP tool hints. The MCP host owns
 * the human-approval UX, so the server can't enforce a gate itself — instead
 * it advertises which tools read vs write and which warrant confirmation:
 *   - `readOnlyHint`    — true when the tool does not mutate persistent state
 *   - `destructiveHint` — true when the tool is HITL-gated (a write the user
 *                         should approve); only meaningful for non-read-only
 *                         tools per the MCP spec.
 *   - `idempotentHint`  — likewise writer-only: repeating the call is a no-op.
 *   - `openWorldHint`   — the tool reaches the public internet.
 */
export const toToolAnnotations = (tool: SharedTool): ToolAnnotations => ({
  readOnlyHint: !tool.writes,
  destructiveHint: tool.mutating,
  ...(tool.idempotent === undefined ? {} : { idempotentHint: tool.idempotent }),
  ...(tool.openWorld === undefined ? {} : { openWorldHint: tool.openWorld }),
});

/**
 * `artifact_get_chunks` -> `Artifact Get Chunks`. Derived rather than stored so
 * every shared tool gets a display name for free.
 */
export const toToolTitle = (name: string): string =>
  name
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

/**
 * Wraps a shared executor as an MCP tool handler.
 *
 * The executor's Zod output schema is published as the tool's `outputSchema`,
 * so the success branch must return conforming `structuredContent`. The output
 * is re-parsed here rather than trusted: with an `outputSchema` declared the
 * SDK validates every success result, and an executor drifting from its own
 * schema would otherwise surface as an opaque protocol error rather than a tool
 * error the model can read and act on.
 */
export const adaptSharedTool =
  (
    tool: SharedTool,
    services: AgentToolServices,
  ): ((
    args: unknown,
    workspaceId: string,
    extra?: McpToolCallExtra,
  ) => Promise<CallToolResult>) =>
  async (args, workspaceId, extra) => {
    const result = await tool.execute(args as never, services, {
      workspaceId,
      traceId: extra?.traceId,
      signal: extra?.signal,
      onProgress: extra?.onProgress,
    });
    return match(
      result,
      (output): CallToolResult => {
        const parsed = tool.output.safeParse(output);
        if (!parsed.success) {
          logger.error(
            { tool: tool.name, issues: parsed.error.issues },
            "Shared tool output did not match its declared schema",
          );
          return toolError(
            `${tool.name} returned a result that does not match its output schema.`,
          );
        }
        return structuredToolResult(parsed.data);
      },
      (err: Error) => {
        logger.error(
          { tool: tool.name, error: toLoggableError(err) },
          "MCP tool executor failed",
        );
        return toolError(`${tool.name} failed: ${err.message}`);
      },
    );
  };

export const healthCheckOutput = z.object({
  status: z.enum(["healthy", "degraded"]),
  workspaceId: z.string(),
  /** Per-dependency reachability; a failing check explains itself in `detail`. */
  checks: z.array(
    z.object({
      name: z.string(),
      ok: z.boolean(),
      detail: z.string().optional(),
    }),
  ),
});

export type HealthCheckOutput = z.infer<typeof healthCheckOutput>;
type HealthCheck = HealthCheckOutput["checks"][number];

const toHealthCheck = async <T>(
  name: string,
  probe: ResultAsync<T, Error>,
): Promise<HealthCheck> =>
  match(
    await probe,
    (): HealthCheck => ({ name, ok: true }),
    (err: Error): HealthCheck => ({ name, ok: false, detail: err.message }),
  );

/**
 * Probes the dependencies a tool call would need. The previous implementation
 * reported "healthy" unconditionally, which told a model diagnosing a failure
 * exactly nothing.
 */
const runHealthChecks = async (
  services: AgentToolServices,
): Promise<HealthCheck[]> =>
  Promise.all([
    toHealthCheck("database", services.workspaceRepo.list()),
    toHealthCheck("model_catalog", services.llmModelRepo.list()),
  ]);

/**
 * Registers the canonical RenkonOS tool surface on an MCP server. The
 * shared executors live in `@renkonos/agent-tools`; this file is just the
 * MCP-shaped adapter, plus the `health_check` diagnostic that has no
 * shared implementation (intentionally MCP-only).
 *
 * Adding a new shared capability: add it to `TOOL_NAMES` + `sharedTools`
 * in `@renkonos/agent-tools` and it surfaces here automatically (or the
 * registry-cover test fails).
 *
 * On prompt injection: the dashboard agent wraps every tool in a per-turn
 * mutation gate that refuses writes once retrieved (untrusted) content has
 * entered the turn. MCP has no turn for such a gate to scope to — the host
 * owns the loop — so this adapter deliberately ships without one and relies
 * on the host honoring `destructiveHint` for approval.
 */
export function registerDefaultTools(ctx: DefaultToolsContext): void {
  const { registerTool, services } = ctx;

  registerTool(
    "health_check",
    "Check that RenkonOS's database and model catalog are reachable",
    z.object({}),
    {
      title: "Health Check",
      outputSchema: healthCheckOutput,
      annotations: { readOnlyHint: true, idempotentHint: true },
      handler: async (_args, workspaceId) => {
        const checks = await runHealthChecks(services);
        return structuredToolResult({
          status: checks.every((check) => check.ok) ? "healthy" : "degraded",
          workspaceId,
          checks,
        } satisfies HealthCheckOutput);
      },
    },
  );

  for (const name of TOOL_NAMES) {
    const tool = sharedTools[name];
    registerTool(tool.name, tool.description, tool.input, {
      title: toToolTitle(tool.name),
      ...(isPublishableSchema(tool.name, tool.output)
        ? { outputSchema: tool.output }
        : {}),
      annotations: toToolAnnotations(tool),
      handler: adaptSharedTool(tool, services) as never,
    });
  }
}

/**
 * `tools/list` serializes every registered schema in one response, so a schema
 * Zod cannot express as JSON Schema (`z.date()` is the one that reached prod)
 * doesn't just omit its own tool — it fails the whole response, and the client
 * sees no tools at all. Checking here degrades that to one tool losing its
 * declared output shape, which costs client-side validation of that tool's
 * result and nothing else.
 *
 * `tool-schemas.spec.ts` asserts no shared tool actually needs this; it exists
 * so a future one is a warning in the log rather than a dead MCP surface.
 */
function isPublishableSchema(name: string, schema: z.ZodTypeAny): boolean {
  try {
    z.toJSONSchema(schema, { io: "output" });
    return true;
  } catch (error) {
    logger.warn(
      { tool: name, err: toLoggableError(error) },
      "mcp: output schema is not representable as JSON Schema; " +
        "registering the tool without it",
    );
    return false;
  }
}

/**
 * The set of tool names this adapter registers. Includes the MCP-only
 * diagnostic tools plus the full shared surface. Used by the registry
 * parity test.
 */
export const mcpRegisteredToolNames: ReadonlySet<string> = new Set<string>([
  "health_check",
  ...TOOL_NAMES,
]);

export type { ToolName };
