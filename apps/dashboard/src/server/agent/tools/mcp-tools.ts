import type { Client, Tool as McpToolDef } from "@modelcontextprotocol/client";
import { isErr } from "@onrails/result";
import {
  assertMutationAllowed,
  type MutationGate,
  markUntrustedContentSeen,
} from "@renkonos/agent-tools";
import {
  logger,
  type McpClientConfig,
  type Settings,
  withTimeoutSignal,
} from "@renkonos/core";
import { getMcpClient, listAllTools } from "@renkonos/mcp-client";
import { dynamicTool, jsonSchema, type Tool, type ToolSet } from "ai";

export type McpToolBindingContext = {
  settings: Settings;
  mutationGate: MutationGate;
  /**
   * Overrides `MCP_DISCOVERY_BUDGET_MS`. Only the discovery-resilience specs
   * set this: the branch they cover is only reachable by outlasting the
   * budget, so with the production 5s baked in they had no way to assert it
   * except to wait 5s of real time, which made one test 30% of the unit
   * suite. Left unset everywhere else.
   */
  discoveryBudgetMs?: number;
};

/**
 * Flat namespacing: `mcp__<clientId>__<toolName>` keeps every remote tool a
 * top-level entry in the turn's `ToolSet` (no nested/grouped tool-of-tools
 * indirection for the model to reason through) while still avoiding name
 * collisions across multiple configured servers.
 */
const namespacedToolName = (clientId: string, toolName: string): string =>
  `mcp__${clientId}__${toolName}`;

const extractErrorText = (content: unknown): string =>
  !Array.isArray(content)
    ? ""
    : content
        .filter(
          (c): c is { type: "text"; text: string } =>
            typeof c === "object" &&
            c !== null &&
            (c as { type?: unknown }).type === "text" &&
            typeof (c as { text?: unknown }).text === "string",
        )
        .map((c) => c.text)
        .join("\n");

/**
 * Ceiling on the text a single remote tool result can inject into the turn.
 * A remote server chooses its own payload size, so an unbounded result can
 * evict the conversation from the model's context window in one call.
 */
const MAX_MCP_TEXT_CHARS = 24_000;

/**
 * Applies the ceiling to every part of a remote result the model will see:
 * the text blocks and `structuredContent` alike. Other content types
 * (image/resource) are left structurally intact. The markers are deliberately
 * model-facing: a truncated read should look truncated, so the agent can
 * narrow its query rather than treating a cut-off payload as the whole answer.
 */
function boundResult(
  result: Awaited<ReturnType<Client["callTool"]>>,
  toolName: string,
): unknown {
  const bounded = boundStructuredContent(result, toolName);
  return !Array.isArray(bounded.content)
    ? bounded
    : { ...bounded, content: boundTextBlocks(bounded.content, toolName) };
}

/**
 * Replaced wholesale rather than trimmed: there is no generic way to shrink an
 * arbitrary object without lying about its shape.
 */
function boundStructuredContent<T extends object>(
  result: T,
  toolName: string,
): T {
  const structured = (result as { structuredContent?: unknown })
    .structuredContent;
  if (structured === undefined) return result;
  const text = JSON.stringify(structured) ?? "";
  if (text.length <= MAX_MCP_TEXT_CHARS) return result;
  logger.warn(
    { tool: toolName, originalChars: text.length },
    "agent.turn: dropped oversized mcp structuredContent",
  );
  return {
    ...result,
    structuredContent: {
      truncated: true,
      note: `${toolName} returned ${text.length} characters of structured content, over the ${MAX_MCP_TEXT_CHARS} limit. Narrow the query and call again.`,
      preview: text.slice(0, MAX_MCP_TEXT_CHARS),
    },
  };
}

function boundTextBlocks(content: unknown[], toolName: string): unknown[] {
  let remaining = MAX_MCP_TEXT_CHARS;
  return content.map((block) => {
    const isText =
      typeof block === "object" &&
      block !== null &&
      (block as { type?: unknown }).type === "text" &&
      typeof (block as { text?: unknown }).text === "string";
    if (!isText) return block;
    const text = (block as { text: string }).text;
    if (text.length <= remaining) {
      remaining -= text.length;
      return block;
    }
    const kept = text.slice(0, Math.max(0, remaining));
    remaining = 0;
    logger.warn(
      { tool: toolName, originalChars: text.length, keptChars: kept.length },
      "agent.turn: truncated oversized mcp tool result",
    );
    return {
      ...block,
      text: `${kept}\n\n[truncated: ${toolName} returned ${text.length} characters, limit ${MAX_MCP_TEXT_CHARS}]`,
    };
  });
}

function wrapMcpTool(
  clientId: string,
  client: Client,
  mcpTool: McpToolDef,
  config: McpClientConfig,
  ctx: McpToolBindingContext,
): Tool {
  // Fail-closed (packages/core/settings/settings.ts McpClientPolicySchema): a tool
  // absent from `allowWrites` is treated as mutating regardless of the
  // server's own readOnlyHint/destructiveHint annotations, which are
  // informational per the MCP spec, not a trust boundary a remote server
  // can self-declare into (ADR 0005).
  const trustedWrite = config.allowWrites.includes(mcpTool.name);

  return dynamicTool({
    description:
      mcpTool.description ?? `${mcpTool.name} (remote tool via ${clientId})`,
    inputSchema: jsonSchema(mcpTool.inputSchema ?? { type: "object" }),
    execute: async (args, opts) => {
      assertMutationAllowed({
        toolName: mcpTool.name,
        // Unconditional, not `!trustedWrite`: `allowWrites` waives the
        // approval prompt, not the injection backstop. An allow-listed write
        // running after retrieval is the one with nobody left in the loop.
        mutating: true,
        blockAfterRetrieval: ctx.settings.agent.blockMutationsAfterRetrieval,
        gate: ctx.mutationGate,
      });
      const timeoutMs = ctx.settings.agent.toolTimeoutMs;
      const result = await client.callTool(
        {
          name: mcpTool.name,
          arguments: (args ?? {}) as Record<string, unknown>,
        },
        // `RequestOptions` is `callTool`'s second parameter in MCP v2 — v1 took
        // a `resultSchema` here, and passing options in its place ran the call
        // unbounded. Without a signal the remote call also outlives an aborted
        // turn.
        {
          // Remote tools are `dynamicTool`s and never pass through
          // `wrapSharedTool`, so this is the only deadline they get.
          signal: withTimeoutSignal(opts?.abortSignal, timeoutMs),
          timeout: timeoutMs,
          resetTimeoutOnProgress: true,
          // Without a total ceiling the reset above is an open door: progress
          // notifications faster than `timeout` hold the turn open forever.
          maxTotalTimeout: timeoutMs,
        },
      );
      if (result.isError) {
        throw new Error(
          extractErrorText(result.content) || `${mcpTool.name} failed`,
        );
      }
      // Every remote payload is content we did not author, allow-listed or
      // not, so any successful remote call arms the retrieval gate for the
      // rest of the turn.
      markUntrustedContentSeen(ctx.mutationGate);
      return boundResult(result, mcpTool.name);
    },
    // Unconditional (not gated by settings.agent.confirmMutations, unlike
    // wrap-tool.ts's internal-tool gate): an un-allow-listed remote tool has
    // no declared mutation semantics we can trust, so approval is the only
    // real lever we have over its side effects.
    ...(trustedWrite ? {} : { needsApproval: true }),
  });
}

/**
 * Budget for discovering one client's tools. This runs before the first token
 * of the turn, so an unreachable server would otherwise add its full connect
 * cost to time-to-first-token — a cold stdio connect is ~37s (bunx package
 * resolution). Past the budget the client's tools are skipped for this turn;
 * the connection attempt itself continues in the registry cache, so a slow
 * server typically becomes available on a later turn.
 */
const MCP_DISCOVERY_BUDGET_MS = 5_000;

type BoundEntry = readonly [string, Tool];

/** Resolves to `null` when `work` outlasts `budgetMs`. */
async function withDiscoveryBudget<T>(
  work: Promise<T>,
  budgetMs: number,
): Promise<T | null> {
  const timeout = new Promise<null>((resolve) => {
    setTimeout(() => resolve(null), budgetMs).unref?.();
  });
  return Promise.race([work, timeout]);
}

async function bindOneClient(
  clientId: string,
  config: McpClientConfig,
  ctx: McpToolBindingContext,
): Promise<BoundEntry[]> {
  const clientResult = await getMcpClient(clientId, config);
  if (isErr(clientResult)) {
    logger.warn(
      { err: clientResult.error, clientId },
      "agent.turn: mcp client connect failed; skipping its tools",
    );
    return [];
  }
  const client = clientResult.value;
  const toolsResult = await listAllTools(client);
  if (isErr(toolsResult)) {
    logger.warn(
      { err: toolsResult.error, clientId },
      "agent.turn: mcp listTools failed; skipping its tools",
    );
    return [];
  }
  return toolsResult.value.map(
    (mcpTool) =>
      [
        namespacedToolName(clientId, mcpTool.name),
        wrapMcpTool(clientId, client, mcpTool, config, ctx),
      ] as const,
  );
}

/**
 * Lists tools from every configured MCP client and flat-binds them into the
 * turn's tool set. A single misbehaving client (connect failure, listTools
 * error, or one that simply never answers) is logged and skipped rather than
 * failing or stalling the whole turn — the agent should still answer using its
 * other tools.
 */
export async function bindMcpTools(
  ctx: McpToolBindingContext,
): Promise<ToolSet> {
  const entries = Object.entries(ctx.settings.mcpClients);
  if (entries.length === 0) return {};

  const budgetMs = ctx.discoveryBudgetMs ?? MCP_DISCOVERY_BUDGET_MS;
  const bound = await Promise.all(
    entries.map(async ([clientId, config]) => {
      const result = await withDiscoveryBudget(
        bindOneClient(clientId, config, ctx),
        budgetMs,
      );
      if (result === null) {
        logger.warn(
          { clientId, budgetMs },
          "agent.turn: mcp tool discovery exceeded its budget; skipping its tools this turn",
        );
        return [];
      }
      return result;
    }),
  );

  return Object.fromEntries(bound.flat());
}
