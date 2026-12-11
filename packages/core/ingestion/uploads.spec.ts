import { afterEach, describe, expect, test } from "bun:test";
import { detectOriginalKind, originalPath, originalsDir } from "./uploads";

const HOME_BEFORE = process.env.RENKONOS_HOME;
afterEach(() => {
  if (HOME_BEFORE === undefined) delete process.env.RENKONOS_HOME;
  else process.env.RENKONOS_HOME = HOME_BEFORE;
});

describe("originals paths", () => {
  test("originalPath nests under originalsDir with the artifact id + ext", () => {
    process.env.RENKONOS_HOME = "/srv/renkonos";
    expect(originalsDir()).toBe("/srv/renkonos/originals");
    expect(originalPath("abc-123", "pdf")).toBe(
      "/srv/renkonos/originals/abc-123.pdf",
    );
  });
});

describe("detectOriginalKind", () => {
  test.each([
    ["application/pdf", "whatever", "application/pdf", "pdf"],
    ["application/pdf; charset=binary", "x", "application/pdf", "pdf"],
    ["", "report.PDF", "application/pdf", "pdf"],
    ["text/markdown", "readme", "text/markdown", "md"],
    ["text/x-markdown", "readme", "text/markdown", "md"],
    ["", "notes.md", "text/markdown", "md"],
    ["", "notes.markdown", "text/markdown", "md"],
    ["", "notes.mdx", "text/markdown", "md"],
  ] as const)(
    "(%p, %p) → %p/.%p",
    (mimeType, filename, expectedMime, expectedExt) => {
      expect(detectOriginalKind(mimeType, filename)).toEqual({
        mimeType: expectedMime,
        ext: expectedExt,
      });
    },
  );

  test.each([
    ["text/html", "page.html"],
    ["text/plain", "notes.txt"],
    ["application/octet-stream", "blob.bin"],
    ["", "unknown"],
  ] as const)("(%p, %p) → null", (mimeType, filename) => {
    expect(detectOriginalKind(mimeType, filename)).toBeNull();
  });
});
