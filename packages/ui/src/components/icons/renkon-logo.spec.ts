import { describe, expect, test } from "bun:test";
import { resolveRenkonMotion } from "./renkon-logo";

describe("resolveRenkonMotion", () => {
  test("defaults and true → enter draw", () => {
    expect(resolveRenkonMotion(undefined)).toBe("enter");
    expect(resolveRenkonMotion(true)).toBe("enter");
  });

  test("false → static", () => {
    expect(resolveRenkonMotion(false)).toBe("none");
  });

  test("loop → breath spinner", () => {
    expect(resolveRenkonMotion("loop")).toBe("loop");
  });
});
