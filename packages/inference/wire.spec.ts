import { describe, expect, it } from "bun:test";
import { isErr, isOk } from "@onrails/result";
import type { ToolDefinition } from "./provider";
import {
  parseToolArguments,
  parseWith,
  textFromContent,
  toFunctionTools,
  toToolCalls,
} from "./wire";

describe("parseToolArguments", () => {
  it("errs on malformed JSON", () => {
    const result = parseToolArguments("{not json");
    expect(isErr(result)).toBe(true);
  });

  it("parses a valid JSON object into a record", () => {
    const result = parseToolArguments('{"query":"cats","limit":5}');
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value).toEqual({ query: "cats", limit: 5 });
    }
  });

  it("catches valid JSON that isn't an object to {}", () => {
    for (const raw of ['"just a string"', "42", "null", "[1,2,3]"]) {
      const result = parseToolArguments(raw);
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.value).toEqual({});
    }
  });
});

describe("toToolCalls", () => {
  it("passes through undefined", () => {
    const result = toToolCalls(undefined);
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toBeUndefined();
  });

  it("returns an empty array for an empty tool-call list", () => {
    const result = toToolCalls([]);
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toEqual([]);
  });

  it("maps multiple calls, parsing each argument payload", () => {
    const result = toToolCalls([
      { function: { name: "search", arguments: '{"q":"a"}' } },
      { function: { name: "fetch", arguments: '{"id":1}' } },
    ]);
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value).toEqual([
        { name: "search", arguments: { q: "a" } },
        { name: "fetch", arguments: { id: 1 } },
      ]);
    }
  });

  it("errs on the first malformed arguments payload", () => {
    const result = toToolCalls([
      { function: { name: "search", arguments: '{"q":"a"}' } },
      { function: { name: "broken", arguments: "{not json" } },
    ]);
    expect(isErr(result)).toBe(true);
  });
});

describe("toFunctionTools", () => {
  it("passes through undefined", () => {
    expect(toFunctionTools(undefined)).toBeUndefined();
  });

  it("returns an empty array for an empty tool list", () => {
    expect(toFunctionTools([])).toEqual([]);
  });

  it("maps ToolDefinition[] to the OpenAI-shaped function-tool wrapper", () => {
    const tools: ToolDefinition[] = [
      {
        name: "search",
        description: "Searches memory",
        parameters: { type: "object", properties: {} },
      },
    ];
    expect(toFunctionTools(tools)).toEqual([
      {
        type: "function",
        function: {
          name: "search",
          description: "Searches memory",
          parameters: { type: "object", properties: {} },
        },
      },
    ]);
  });
});

describe("textFromContent", () => {
  it("returns a plain string as-is", () => {
    expect(textFromContent("hello")).toBe("hello");
  });

  it("returns an empty string for null and undefined", () => {
    expect(textFromContent(null)).toBe("");
    expect(textFromContent(undefined)).toBe("");
  });

  it("returns an empty string for an empty content-part array", () => {
    expect(textFromContent([])).toBe("");
  });

  it("joins multi-part text content and drops non-text / textless parts", () => {
    const content = [
      { type: "text", text: "Hello, " },
      { type: "image", text: "ignored" },
      { type: "text", text: undefined },
      { type: "text", text: "world!" },
    ];
    expect(textFromContent(content)).toBe("Hello, world!");
  });
});

describe("parseWith", () => {
  const schema = {
    parseAsync: async (value: unknown) => {
      if (typeof value !== "string") throw new Error("not a string");
      return value.toUpperCase();
    },
  };

  it("resolves Ok with the parsed value on success", async () => {
    const result = await parseWith(schema)("hi");
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toBe("HI");
  });

  it("resolves Err when the schema rejects the value", async () => {
    const result = await parseWith(schema)(42);
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.message).toBe("not a string");
  });
});
