import { describe, expect, test } from "bun:test";
import { githubHttpFileJobFields } from "./github-http-file";

describe("githubHttpFileJobFields", () => {
  test("stamps title and repo/path provenance for a raw file", () => {
    expect(
      githubHttpFileJobFields(
        { owner: "owner", repo: "cognee", ref: "main" },
        { path: "src/a.ts", rawUrl: "https://raw/a.ts" },
      ),
    ).toEqual({
      url: "https://raw/a.ts",
      title: "cognee/src/a.ts",
      metadata: {
        source: "github",
        repo: "owner/cognee",
        ref: "main",
        path: "src/a.ts",
      },
    });
  });
});
