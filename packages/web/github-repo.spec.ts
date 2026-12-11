import { describe, expect, test } from "bun:test";
import { isErr, isOk, unwrapOk } from "@renkonos/core";
import { listRepoFiles, parseGithubRepoUrl } from "./github-repo";

describe("parseGithubRepoUrl", () => {
  test("parses a plain repo URL", () => {
    expect(parseGithubRepoUrl("https://github.com/owner/repo")).toEqual({
      owner: "owner",
      repo: "repo",
    });
  });

  test("strips a .git suffix", () => {
    expect(parseGithubRepoUrl("https://github.com/owner/repo.git")).toEqual({
      owner: "owner",
      repo: "repo",
    });
  });

  test("extracts the ref and subpath from a /tree/ URL", () => {
    expect(
      parseGithubRepoUrl("https://github.com/owner/repo/tree/develop/src"),
    ).toEqual({
      owner: "owner",
      repo: "repo",
      ref: "develop",
      subpath: "src",
    });
  });

  test("extracts the ref with no subpath from a /tree/<ref> URL", () => {
    expect(
      parseGithubRepoUrl("https://github.com/owner/repo/tree/develop"),
    ).toEqual({ owner: "owner", repo: "repo", ref: "develop" });
  });

  test("accepts owner/repo shorthand", () => {
    expect(parseGithubRepoUrl("owner/repo")).toEqual({
      owner: "owner",
      repo: "repo",
    });
  });

  test("rejects non-GitHub URLs", () => {
    expect(parseGithubRepoUrl("https://gitlab.com/owner/repo")).toBeNull();
    expect(parseGithubRepoUrl("not a url at all !!")).toBeNull();
  });
});

type StubTree = {
  tree: Array<{ path: string; type: string; size?: number }>;
  truncated: boolean;
};

/** Canned GitHub API responses keyed by path suffix. */
const stubFetch = (tree: StubTree): typeof fetch =>
  (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input.toString();
    const body = url.includes("/git/trees/")
      ? tree
      : { default_branch: "main" };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;

describe("listRepoFiles", () => {
  test("keeps text files and maps them to raw URLs", async () => {
    const result = await listRepoFiles("https://github.com/o/r", {
      fetchImpl: stubFetch({
        truncated: false,
        tree: [
          { path: "README.md", type: "blob", size: 100 },
          { path: "src/index.ts", type: "blob", size: 200 },
          { path: "src", type: "tree" },
        ],
      }),
    });
    expect(isOk(result)).toBe(true);
    const listing = unwrapOk(result);
    expect(listing.ref).toBe("main");
    expect(listing.files.map((f) => f.path)).toEqual([
      "README.md",
      "src/index.ts",
    ]);
    expect(listing.files[0]?.rawUrl).toBe(
      "https://raw.githubusercontent.com/o/r/main/README.md",
    );
  });

  test("filters vendored dirs, lockfiles, binaries, and oversize blobs", async () => {
    const result = await listRepoFiles("https://github.com/o/r", {
      maxFileBytes: 1000,
      fetchImpl: stubFetch({
        truncated: false,
        tree: [
          { path: "keep.ts", type: "blob", size: 10 },
          { path: "node_modules/dep/index.js", type: "blob", size: 10 },
          { path: "bun.lock", type: "blob", size: 10 },
          { path: "logo.png", type: "blob", size: 10 },
          { path: "huge.ts", type: "blob", size: 5000 },
        ],
      }),
    });
    expect(unwrapOk(result).files.map((f) => f.path)).toEqual(["keep.ts"]);
  });

  test("caps at maxFiles and flags truncation", async () => {
    const result = await listRepoFiles("https://github.com/o/r", {
      maxFiles: 2,
      fetchImpl: stubFetch({
        truncated: false,
        tree: [
          { path: "a.ts", type: "blob", size: 1 },
          { path: "b.ts", type: "blob", size: 1 },
          { path: "c.ts", type: "blob", size: 1 },
        ],
      }),
    });
    const listing = unwrapOk(result);
    expect(listing.files).toHaveLength(2);
    expect(listing.matched).toBe(3);
    expect(listing.truncated).toBe(true);
  });

  test("scopes the listing to a /tree/<ref>/<subpath> directory", async () => {
    const result = await listRepoFiles(
      "https://github.com/o/r/tree/main/docs",
      {
        fetchImpl: stubFetch({
          truncated: false,
          tree: [
            { path: "docs/guide.md", type: "blob", size: 10 },
            { path: "docs/api/ref.md", type: "blob", size: 10 },
            { path: "src/index.ts", type: "blob", size: 10 },
          ],
        }),
      },
    );
    const listing = unwrapOk(result);
    expect(listing.ref).toBe("main");
    expect(listing.files.map((f) => f.path)).toEqual([
      "docs/guide.md",
      "docs/api/ref.md",
    ]);
  });

  test("uses an explicit ref without a default-branch lookup", async () => {
    const result = await listRepoFiles("https://github.com/o/r", {
      ref: "v1.2.3",
      fetchImpl: stubFetch({
        truncated: false,
        tree: [{ path: "a.ts", type: "blob", size: 1 }],
      }),
    });
    const listing = unwrapOk(result);
    expect(listing.ref).toBe("v1.2.3");
    expect(listing.files[0]?.rawUrl).toContain("/o/r/v1.2.3/a.ts");
  });

  test("rejects a non-GitHub URL", async () => {
    const result = await listRepoFiles("https://gitlab.com/o/r");
    expect(isErr(result)).toBe(true);
  });
});
