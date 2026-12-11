import { describe, expect, test } from "bun:test";
import { loaderDepsFromSearch, parseEntitiesSearchParams } from "./types";

describe("parseEntitiesSearchParams", () => {
  test("parses entity filters from URL search", () => {
    expect(
      parseEntitiesSearchParams({
        q: "openai",
        type: "org",
        page: "3",
        entity: "entity-1",
      }),
    ).toEqual({
      q: "openai",
      type: "org",
      page: 3,
      entity: "entity-1",
    });
  });

  test("leaves absent filters undefined so URLs stay clean", () => {
    const result = parseEntitiesSearchParams({});

    expect(result).toEqual({
      q: undefined,
      type: undefined,
      page: undefined,
      entity: undefined,
    });
    expect(Object.values(result).every((v) => v === undefined)).toBe(true);
  });

  test("treats empty strings as absent", () => {
    const result = parseEntitiesSearchParams({ q: "", type: "", entity: "" });
    expect(result.q).toBeUndefined();
    expect(result.type).toBeUndefined();
    expect(result.entity).toBeUndefined();
  });

  test("normalizes the all-types sentinel to absent", () => {
    expect(parseEntitiesSearchParams({ type: "all" }).type).toBeUndefined();
  });

  test("clamps page to a positive integer", () => {
    // A bare Number() let these through as NaN, which reached the
    // repository as offset: NaN.
    expect(parseEntitiesSearchParams({ page: "abc" }).page).toBeUndefined();
    expect(parseEntitiesSearchParams({ page: "" }).page).toBeUndefined();
    expect(parseEntitiesSearchParams({ page: "0" }).page).toBe(1);
    expect(parseEntitiesSearchParams({ page: "-4" }).page).toBe(1);
    expect(parseEntitiesSearchParams({ page: "2.9" }).page).toBe(2);
    expect(parseEntitiesSearchParams({ page: 7 }).page).toBe(7);
  });
});

describe("loaderDepsFromSearch", () => {
  test("defaults page to 1 and passes filters through untouched", () => {
    expect(loaderDepsFromSearch({})).toEqual({
      q: undefined,
      type: undefined,
      page: 1,
    });
    expect(loaderDepsFromSearch({ q: "acme", type: "org", page: 4 })).toEqual({
      q: "acme",
      type: "org",
      page: 4,
    });
  });

  test("excludes entity so opening the sheet does not refetch the page", () => {
    expect(loaderDepsFromSearch({ entity: "entity-1" })).toEqual({
      q: undefined,
      type: undefined,
      page: 1,
    });
  });
});
