import { describe, expect, test } from "bun:test";
import type { ArtifactTreeItem } from "~/server/services";
import { segmentsFor } from "./artifact-tree-path";

const item = (
  overrides: Partial<ArtifactTreeItem> & Pick<ArtifactTreeItem, "title">,
): ArtifactTreeItem => ({
  id: "a1",
  type: "web",
  repo: null,
  path: null,
  ...overrides,
});

describe("segmentsFor", () => {
  test("nests git files under repo + path", () => {
    expect(
      segmentsFor(
        item({
          title: "cognee/src/a.ts",
          type: "code",
          repo: "owner/cognee",
          path: "src/a.ts",
        }),
      ),
    ).toEqual(["owner/cognee", "src", "a.ts"]);
  });

  test("nests path-only artifacts (zip) by path segments", () => {
    expect(
      segmentsFor(
        item({
          title: "archive/src/a.ts",
          path: "src/a.ts",
        }),
      ),
    ).toEqual(["src", "a.ts"]);
  });

  test("splits slashy titles when metadata.path is missing", () => {
    // HTTP repo ingest historically titled files `repo/path` with no path meta.
    expect(segmentsFor(item({ title: "cognee/.coderabbit.yaml" }))).toEqual([
      "cognee",
      ".coderabbit.yaml",
    ]);
    expect(segmentsFor(item({ title: "cognee/src/index.ts" }))).toEqual([
      "cognee",
      "src",
      "index.ts",
    ]);
  });

  test("keeps plain titles flat", () => {
    expect(
      segmentsFor(
        item({
          title: "Building an Agentic RAG Pipeline with Cognee",
        }),
      ),
    ).toEqual(["Building an Agentic RAG Pipeline with Cognee"]);
  });
});
