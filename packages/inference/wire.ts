import { err, isErr, ok, type Result, type ResultAsync } from "@onrails/result";
import { tryAsync, trySync } from "@renkonos/core";
import { z } from "zod";
import type { ChatResponse, ToolDefinition } from "./provider";

/**
 * Wire-format helpers shared by the providers: every backend RenkonOS
 * targets speaks an OpenAI-shaped dialect for tools, tool-call
 * arguments, and message content parts.
 */

// Tool-call arguments are tool-defined JSON. Validate as a record at this
// boundary (each tool additionally checks its own arg shape on dispatch);
// `.catch({})` keeps a malformed/non-object payload from throwing.
const TOOL_ARGS_SCHEMA = z.record(z.string(), z.unknown()).catch({});

export const parseToolArguments = (
  raw: string,
): Result<Record<string, unknown>, Error> =>
  trySync(() => TOOL_ARGS_SCHEMA.parse(JSON.parse(raw)));

type WireToolCall = { function: { name: string; arguments: string } };

/**
 * Maps wire tool calls (JSON-string arguments) to ChatResponse tool
 * calls; Err on the first malformed arguments payload.
 */
export function toToolCalls(
  calls: readonly WireToolCall[] | undefined,
): Result<ChatResponse["toolCalls"], Error> {
  if (!calls) return ok(undefined);
  const out: NonNullable<ChatResponse["toolCalls"]> = [];
  for (const call of calls) {
    const args = parseToolArguments(call.function.arguments);
    if (isErr(args)) return err(args.error);
    out.push({ name: call.function.name, arguments: args.value });
  }
  return ok(out);
}

/** Maps our ToolDefinition[] to the OpenAI-shaped `tools` request field. */
export const toFunctionTools = (tools: ToolDefinition[] | undefined) =>
  tools?.map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));

type ContentPart = { type: string; text?: string };

/** Flattens string | content-part[] | null message content to text. */
export function textFromContent(
  content: string | readonly ContentPart[] | null | undefined,
): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => part.type === "text" && part.text !== undefined)
      .map((part) => part.text)
      .join("");
  }
  return "";
}

type AsyncParser<T> = { parseAsync(value: unknown): Promise<T> };

/** Curried zod parse into ResultAsync — for validating wire responses. */
export const parseWith =
  <T>(schema: AsyncParser<T>) =>
  (value: unknown): ResultAsync<T, Error> =>
    tryAsync(schema.parseAsync(value));
