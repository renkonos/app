import { logger } from "@renkonos/core";
import { jsonSchema, type Tool } from "ai";
import { z } from "zod";

/**
 * JSON Schema keywords that cost prompt tokens on every step and buy the model
 * nothing. `pattern` is the expensive one: Zod emits a ~260-byte regex for each
 * `z.iso.datetime()` / `z.uuid()` field, and across the tool registry that is
 * ~1.1k tokens of regex the model never reads — it works from `description` and
 * `format`. Server-side validation is unaffected: the executor still parses
 * every call with the original Zod schema (see `wrap-tool.ts`).
 */
const DROPPED_KEYWORDS = new Set(["pattern"]);

const prune = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(prune);
  if (node === null || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node as Record<string, unknown>)
      .filter(([key]) => !DROPPED_KEYWORDS.has(key))
      .map(([key, value]) => [key, prune(value)]),
  );
};

/**
 * Builds the schema the model actually sees: the tool's Zod input, converted
 * and pruned of keywords that only inflate the prompt.
 *
 * Falls back to the Zod schema itself when conversion fails, so a tool with an
 * unconvertible input still binds — a fatter prompt beats a missing tool.
 */
export function modelFacingInputSchema(
  name: string,
  input: z.ZodTypeAny,
): Tool["inputSchema"] {
  try {
    return jsonSchema(
      prune(z.toJSONSchema(input)) as Parameters<typeof jsonSchema>[0],
    );
  } catch (error) {
    logger.warn(
      { tool: name, err: error instanceof Error ? error.message : error },
      "agent.tool: could not convert input schema; sending it unpruned",
    );
    return input as unknown as Tool["inputSchema"];
  }
}
