import type { CallToolResult } from "@modelcontextprotocol/server";

/**
 * A refusal or failure the model is meant to read and act on, rather than a
 * transport-level error the host would surface as a broken connection.
 *
 * Shared by the tool adapter and both pre-execution gates: three hand-built
 * copies of this literal is how one of them ends up shaped differently from
 * the rest.
 */
export const toolError = (text: string): CallToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});

/**
 * A structured result carries the payload twice: once as `structuredContent`
 * for clients that validate against `outputSchema`, once as JSON text, which
 * the spec asks for as the back-compat fallback.
 */
export const structuredToolResult = (payload: unknown): CallToolResult => ({
  structuredContent: payload as CallToolResult["structuredContent"],
  content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
});
