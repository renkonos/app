import { describe, expect, test } from "bun:test";
import {
  displayArtifactType,
  displayArtifactTypeFor,
  isCodeLanguage,
  languageFromPath,
  sourcePathFromArtifact,
  sourcePathSegments,
} from "./code-language";

describe("languageFromPath", () => {
  test("maps common source extensions", () => {
    expect(languageFromPath("src/errors.ts")).toBe("typescript");
    expect(languageFromPath("a.md")).toBe("markdown");
  });

  test("returns null when unknown or missing", () => {
    expect(languageFromPath(undefined)).toBeNull();
    expect(languageFromPath("notes.txt")).toBeNull();
  });
});

describe("sourcePathFromArtifact", () => {
  test("prefers metadata.path", () => {
    expect(
      sourcePathFromArtifact({
        title: "ignored/title.ts",
        metadata: { path: "src/errors.ts" },
      }),
    ).toBe("src/errors.ts");
  });

  test("falls back to slashy title when path missing", () => {
    expect(
      sourcePathFromArtifact({
        title: "cognee/cognee-frontend/src/services/http/errors.ts",
        metadata: { url: "https://raw.githubusercontent.com/…" },
      }),
    ).toBe("cognee/cognee-frontend/src/services/http/errors.ts");
  });

  test("ignores plain article titles", () => {
    expect(
      sourcePathFromArtifact({
        title: "Building an Agentic RAG Pipeline",
        metadata: {},
      }),
    ).toBeUndefined();
  });
});

describe("sourcePathSegments", () => {
  test("prefixes metadata.repo onto metadata.path", () => {
    expect(
      sourcePathSegments({
        title: "cognee/src/a.ts",
        metadata: { source: "git", repo: "owner/cognee", path: "src/a.ts" },
      }),
    ).toEqual(["owner/cognee", "src", "a.ts"]);
  });

  test("splits slashy titles without double-prefixing", () => {
    expect(
      sourcePathSegments({
        title: "cognee/cognee-frontend/src/services/http/errors.ts",
        metadata: {},
      }),
    ).toEqual([
      "cognee",
      "cognee-frontend",
      "src",
      "services",
      "http",
      "errors.ts",
    ]);
  });

  test("returns undefined for plain titles", () => {
    expect(
      sourcePathSegments({
        title: "Building an Agentic RAG Pipeline",
        metadata: {},
      }),
    ).toBeUndefined();
  });
});

describe("displayArtifactType", () => {
  test("relabels web artifacts that are really source files", () => {
    expect(displayArtifactType("web", "src/errors.ts")).toBe("code");
    expect(displayArtifactType("web", "README.md")).toBe("markdown");
  });

  test("leaves non-web types alone", () => {
    expect(displayArtifactType("code", "src/a.ts")).toBe("code");
    expect(displayArtifactType("web", undefined)).toBe("web");
  });
});

describe("displayArtifactTypeFor", () => {
  test("uses path column, then slashy title", () => {
    expect(
      displayArtifactTypeFor({
        type: "web",
        title: "ignored.md",
        path: "src/errors.ts",
      }),
    ).toBe("code");
    expect(
      displayArtifactTypeFor({
        type: "web",
        title: "cognee/src/errors.ts",
      }),
    ).toBe("code");
  });
});

describe("isCodeLanguage", () => {
  test("true only for highlightable non-markdown languages", () => {
    expect(isCodeLanguage("typescript")).toBe(true);
    expect(isCodeLanguage("markdown")).toBe(false);
    expect(isCodeLanguage(null)).toBe(false);
  });
});
