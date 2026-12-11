import type {
  CallToolResult,
  ToolAnnotations,
} from "@modelcontextprotocol/server";
import type { ToolProgress } from "@renkonos/agent-tools";
import type { z } from "zod";

export type McpToolCallExtra = {
  traceId?: string;
  /**
   * Aborted when the client drops the request's stream. Forwarded into
   * `ToolCtx` so executors that poll (queued ingestion) stop and cancel their
   * job instead of running on past the caller.
   */
  signal?: AbortSignal;
  /** Present only when the client sent a `progressToken` with the call. */
  onProgress?: (update: ToolProgress) => void;
};

export type ToolHandler<T extends z.ZodTypeAny = z.ZodTypeAny> = (
  args: z.infer<T>,
  workspaceId: string,
  extra?: McpToolCallExtra,
) => Promise<CallToolResult>;

export interface RegisteredTool<T extends z.ZodTypeAny = z.ZodTypeAny> {
  description: string;
  schema: T;
  handler: ToolHandler<T>;
  /** Human-readable display name for host UIs. */
  title?: string;
  /**
   * Declared shape of the tool's `structuredContent`. When set, the SDK
   * validates every non-error result against it, so a handler that declares
   * one must always populate `structuredContent`.
   */
  outputSchema?: z.ZodTypeAny;
  /**
   * Standard MCP tool hints surfaced to the host so its approval UX can gate
   * writers/destructive tools. The server can't force a human prompt — that's
   * the host's responsibility — so it advertises intent rather than silently
   * presenting every tool as safe.
   */
  annotations?: ToolAnnotations;
}

export type Bindings = {
  RENKONOS_API_KEY?: string;
};

export type Variables = {
  workspaceId: string;
  parsedBody?: unknown;
};

export type RegisterToolOptions<T extends z.ZodTypeAny = z.ZodTypeAny> = {
  title?: string;
  outputSchema?: z.ZodTypeAny;
  annotations?: ToolAnnotations;
  handler: ToolHandler<T>;
};

export type RegisterToolFn = <T extends z.ZodTypeAny>(
  name: string,
  description: string,
  schema: T,
  options: RegisterToolOptions<T>,
) => void;
