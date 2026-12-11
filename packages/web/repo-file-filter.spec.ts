import { describe, expect, test } from "bun:test";
import { isIngestibleRepoFile } from "./repo-file-filter";

describe("isIngestibleRepoFile", () => {
  test("keeps recognized text/source extensions", () => {
    expect(isIngestibleRepoFile("src/index.ts", 100)).toBe(true);
    expect(isIngestibleRepoFile("README.md", 100)).toBe(true);
    expect(isIngestibleRepoFile("a/b/c.py", 100)).toBe(true);
  });

  test("rejects unknown / binary extensions and extensionless files", () => {
    expect(isIngestibleRepoFile("logo.png", 100)).toBe(false);
    expect(isIngestibleRepoFile("bin/tool", 100)).toBe(false);
    expect(isIngestibleRepoFile("data.bin", 100)).toBe(false);
  });

  test("skips vendored directories at any depth", () => {
    expect(isIngestibleRepoFile("node_modules/x/index.js", 10)).toBe(false);
    expect(isIngestibleRepoFile("pkg/dist/out.js", 10)).toBe(false);
    expect(isIngestibleRepoFile(".git/config", 10)).toBe(false);
  });

  test("skips lockfiles", () => {
    expect(isIngestibleRepoFile("bun.lock", 10)).toBe(false);
    expect(isIngestibleRepoFile("a/pnpm-lock.yaml", 10)).toBe(false);
  });

  test("enforces the byte cap", () => {
    expect(isIngestibleRepoFile("big.ts", 5000, 1000)).toBe(false);
    expect(isIngestibleRepoFile("ok.ts", 999, 1000)).toBe(true);
  });
});
