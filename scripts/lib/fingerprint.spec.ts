import { describe, expect, test } from "bun:test";
import { gitBlobHash } from "./fingerprint";

describe("gitBlobHash", () => {
  // Expected ids come from `git hash-object --stdin`.
  test.each([
    ["", "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391"],
    ["what is up, doc?", "bd9dbf5aae1a3862dd1526723246b20206e5fc37"],
    ["caf\u00e9\r\n", "c0631715d745523f80b7e7aedb7ec53df9268442"],
  ])("matches git for %j", (content, id) => {
    expect(gitBlobHash(new TextEncoder().encode(content))).toBe(id);
  });
});
