import { describe, expect, test } from "bun:test";
import { artifactTypeForPath } from "./artifact-type-for-path";

describe("artifactTypeForPath", () => {
  test("marks markdown extensions", () => {
    expect(artifactTypeForPath("docs/README.md")).toBe("markdown");
    expect(artifactTypeForPath("notes.mdx")).toBe("markdown");
  });

  test("marks source files as code", () => {
    expect(artifactTypeForPath("src/errors.ts")).toBe("code");
    expect(artifactTypeForPath("pkg/main.go")).toBe("code");
    expect(
      artifactTypeForPath("cognee/cognee-frontend/src/services/http/errors.ts"),
    ).toBe("code");
  });
});
