import { describe, expect, test } from "bun:test";
import { orJoinQuery } from "./lexical-query";

describe("orJoinQuery", () => {
  test("joins words with the websearch 'or' operator", () => {
    expect(orJoinQuery("keith bostic jerry glanville")).toBe(
      "keith or bostic or jerry or glanville",
    );
  });

  test("leaves a single word unchanged", () => {
    expect(orJoinQuery("xenophon")).toBe("xenophon");
  });

  test("collapses repeated whitespace", () => {
    expect(orJoinQuery("  who   is   older  ")).toBe("who or is or older");
  });

  test("empty input stays empty", () => {
    expect(orJoinQuery("")).toBe("");
    expect(orJoinQuery("   ")).toBe("");
  });
});
