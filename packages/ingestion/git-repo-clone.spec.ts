import { describe, expect, test } from "bun:test";
import { isErr } from "@renkonos/core";
import { cloneAndCollect } from "./git-repo-clone";

describe("cloneAndCollect", () => {
  test("rejects a non-GitHub URL before spawning git", async () => {
    const result = await cloneAndCollect("https://gitlab.com/o/r");
    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.message).toContain("Not a GitHub repository URL");
    }
  });

  test("rejects a non-URL before spawning git", async () => {
    const result = await cloneAndCollect("definitely not a url");
    expect(isErr(result)).toBe(true);
  });
});
