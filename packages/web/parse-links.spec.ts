import { describe, expect, test } from "bun:test";
import { parseMarkdownLinks } from "./parse-links";

describe("parseMarkdownLinks", () => {
  test("extracts http(s) links with their text", () => {
    const md =
      "See [Ada](https://a.test/ada) and [Babbage](http://b.test/bab).";
    expect(parseMarkdownLinks(md)).toEqual([
      { url: "https://a.test/ada", text: "Ada" },
      { url: "http://b.test/bab", text: "Babbage" },
    ]);
  });

  test("dedupes, strips fragments, and ignores non-http links", () => {
    const md =
      "[a](https://x.test/p#sec) [a again](https://x.test/p) [rel](/local) [mail](mailto:x@y.z)";
    expect(parseMarkdownLinks(md)).toEqual([
      { url: "https://x.test/p", text: "a" },
    ]);
  });

  test("excludes the source url and falls back to url when text is empty", () => {
    const md = "[](https://keep.test/x) [self](https://src.test/page)";
    expect(
      parseMarkdownLinks(md, { exclude: "https://src.test/page#frag" }),
    ).toEqual([{ url: "https://keep.test/x", text: "https://keep.test/x" }]);
  });
});
