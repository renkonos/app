import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { modelFacingInputSchema } from "./model-facing-schema";

const asJson = (schema: unknown): string =>
  JSON.stringify((schema as { jsonSchema?: unknown }).jsonSchema ?? schema);

describe("modelFacingInputSchema", () => {
  const input = z.object({
    query: z.string().describe("Natural language query"),
    dateFrom: z.iso.datetime().optional().describe("ISO 8601 lower bound"),
    id: z.uuid().optional(),
  });

  it("drops the regex patterns Zod emits for iso/uuid fields", () => {
    const json = asJson(modelFacingInputSchema("artifact_search", input));
    expect(json).not.toContain("pattern");
    // The full schema carries a ~260-byte regex per such field.
    expect(json.length).toBeLessThan(
      JSON.stringify(z.toJSONSchema(input)).length,
    );
  });

  it("keeps everything the model actually reads", () => {
    const json = asJson(modelFacingInputSchema("artifact_search", input));
    expect(json).toContain("Natural language query");
    expect(json).toContain("ISO 8601 lower bound");
    expect(json).toContain("date-time");
    expect(json).toContain("query");
  });

  it("prunes nested objects and arrays, not just top-level fields", () => {
    const nested = z.object({
      filters: z.object({ at: z.iso.datetime() }),
      ids: z.array(z.uuid()),
    });
    expect(asJson(modelFacingInputSchema("nested", nested))).not.toContain(
      "pattern",
    );
  });

  it("falls back to the Zod schema when conversion fails", () => {
    // A tool that cannot be converted must still bind: a fatter prompt beats
    // a missing tool.
    const unconvertible = z.custom<unknown>(() => true);
    expect(() =>
      modelFacingInputSchema("weird_tool", unconvertible),
    ).not.toThrow();
  });
});
