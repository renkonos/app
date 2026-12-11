import { describe, expect, test } from "bun:test";
import { isErr, isOk } from "@onrails/result";
import type { ExtractInput } from "./port";
import { extractContent, selectExtractor } from "./registry";

const enc = new TextEncoder();
const input = (
  bytes: Uint8Array | string,
  filename: string,
  mimeType = "",
): ExtractInput => ({
  bytes: typeof bytes === "string" ? enc.encode(bytes) : bytes,
  filename,
  mimeType,
});

describe("selectExtractor", () => {
  test("routes a %PDF- magic-byte file to the pdf adapter even when mislabeled", () => {
    const pdfish = input("%PDF-1.7\n…", "report.txt", "text/plain");
    expect(selectExtractor(pdfish)?.id).toBe("pdf");
  });

  test("routes .md to markdown", () => {
    expect(selectExtractor(input("# Hi", "notes.md"))?.id).toBe("markdown");
  });

  test("falls back to plaintext for a bare .txt / valid UTF-8", () => {
    expect(selectExtractor(input("just text", "x.txt"))?.id).toBe("plaintext");
  });

  test("no adapter for binary bytes in an unclaimed format", () => {
    const binary = new Uint8Array([0x00, 0xff, 0xfe, 0x00, 0x01]);
    expect(selectExtractor(input(binary, "mystery.bin"))).toBeUndefined();
  });

  test("routes office formats to anydoc", () => {
    expect(selectExtractor(input("", "deck.pptx"))?.id).toBe("anydoc");
  });
});

describe("extractContent", () => {
  test("markdown content passes through with format markdown", async () => {
    const res = await extractContent(input("# Title\n\nbody", "a.md"));
    expect(isOk(res)).toBe(true);
    if (isOk(res)) {
      expect(res.value.format).toBe("markdown");
      expect(res.value.content).toContain("# Title");
    }
  });

  test("empty file is empty_content", async () => {
    const res = await extractContent(input("   \n  ", "a.txt"));
    expect(isErr(res)).toBe(true);
    if (isErr(res)) expect(res.error.code).toBe("empty_content");
  });

  test("unsupported binary is unsupported_format", async () => {
    const binary = new Uint8Array([0x00, 0xff, 0xfe, 0x00, 0x01]);
    const res = await extractContent(input(binary, "mystery.bin"));
    expect(isErr(res)).toBe(true);
    if (isErr(res)) expect(res.error.code).toBe("unsupported_format");
  });

  test("a claimed office format with corrupt bytes is extract_failed", async () => {
    const binary = new Uint8Array([0x00, 0xff, 0xfe, 0x00, 0x01]);
    const res = await extractContent(input(binary, "mystery.docx"));
    expect(isErr(res)).toBe(true);
    if (isErr(res)) expect(res.error.code).toBe("extract_failed");
  });
});
