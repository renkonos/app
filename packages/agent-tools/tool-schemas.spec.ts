import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { sharedTools } from "./index";
import { TOOL_NAMES } from "./tool-name";

/**
 * The MCP server publishes every tool's input and output schema as JSON Schema
 * in one `tools/list` response. Zod throws on a type it cannot represent
 * (`z.date()` is the one that bit us), and that failure rejects the *whole*
 * response — a client sees no tools at all, not one missing tool. So a single
 * unrepresentable field in a shared schema takes down the entire MCP surface,
 * which is why this is asserted per tool rather than left to an integration
 * test that happens to list them.
 *
 * `io: "output"` matches how the SDK serializes them.
 */
describe.each([...TOOL_NAMES])(
  "%s schemas are JSON-Schema-representable",
  (name) => {
    const tool = sharedTools[name];

    it("converts its input schema", () => {
      expect(() => z.toJSONSchema(tool.input, { io: "output" })).not.toThrow();
    });

    it("converts its output schema", () => {
      expect(() => z.toJSONSchema(tool.output, { io: "output" })).not.toThrow();
    });
  },
);
