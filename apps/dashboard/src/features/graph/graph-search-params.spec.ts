import { describe, expect, test } from "bun:test";
import { parseGraphSearchParams } from "./graph-search-params";

describe("parseGraphSearchParams", () => {
  test("parses graph filters from URL search", () => {
    const result = parseGraphSearchParams({
      q: "openai",
      focus: "entity-1",
      hops: "3",
      layout: "flat",
      renderer: "2d",
    });

    expect(result).toEqual({
      q: "openai",
      focus: "entity-1",
      hops: 3,
      layout: "flat",
      renderer: "2d",
      isolated: undefined,
    });
  });

  test("leaves absent graph filters undefined so URLs stay clean", () => {
    const result = parseGraphSearchParams({});

    expect(result).toEqual({
      q: undefined,
      focus: undefined,
      hops: undefined,
      renderer: undefined,
      layout: undefined,
      isolated: undefined,
    });
    expect(Object.values(result).every((v) => v === undefined)).toBe(true);
  });

  test("treats an empty q as absent", () => {
    expect(parseGraphSearchParams({ q: "" }).q).toBeUndefined();
  });

  test("clamps hops into the supported range", () => {
    expect(parseGraphSearchParams({ hops: "999" }).hops).toBe(4);
    expect(parseGraphSearchParams({ hops: "0" }).hops).toBe(1);
    expect(parseGraphSearchParams({ hops: "-3" }).hops).toBe(1);
    expect(parseGraphSearchParams({ hops: "2.9" }).hops).toBe(2);
  });

  test("leaves non-numeric hops undefined", () => {
    expect(parseGraphSearchParams({ hops: "abc" }).hops).toBeUndefined();
  });

  test("only accepts layout=flat as the 2.5D opt-in", () => {
    expect(parseGraphSearchParams({ layout: "flat" }).layout).toBe("flat");
    expect(parseGraphSearchParams({ layout: "3d" }).layout).toBeUndefined();
    expect(parseGraphSearchParams({ layout: "2d" }).layout).toBeUndefined();
  });
});
