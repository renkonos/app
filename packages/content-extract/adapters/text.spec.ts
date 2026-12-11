import { describe, expect, test } from "bun:test";
import { isErr, isOk } from "@onrails/result";
import { decodeUtf8, isProbablyText } from "../decode";
import type { ExtractInput } from "../port";
import { markdownAdapter } from "./markdown";
import { plaintextAdapter } from "./plaintext";

const enc = new TextEncoder();
const input = (
  text: string | Uint8Array,
  filename: string,
  mimeType = "",
): ExtractInput => ({
  bytes: typeof text === "string" ? enc.encode(text) : text,
  filename,
  mimeType,
});

describe("decodeUtf8", () => {
  test("decodes valid UTF-8", () => {
    const res = decodeUtf8(enc.encode("héllo"));
    expect(isOk(res)).toBe(true);
    if (isOk(res)) expect(res.value).toBe("héllo");
  });
  test("rejects invalid byte sequences", () => {
    const res = decodeUtf8(new Uint8Array([0xff, 0xfe, 0x00]));
    expect(isErr(res)).toBe(true);
    if (isErr(res)) expect(res.error.code).toBe("decode_failed");
  });
  test("isProbablyText: true for UTF-8, false for binary", () => {
    expect(isProbablyText(enc.encode("text"))).toBe(true);
    expect(isProbablyText(new Uint8Array([0x00, 0xff, 0xfe]))).toBe(false);
  });
});

describe("markdownAdapter", () => {
  test("claims .md / text/markdown, not .txt", () => {
    expect(markdownAdapter.canHandle(input("x", "a.md"))).toBe(true);
    expect(markdownAdapter.canHandle(input("x", "a", "text/markdown"))).toBe(
      true,
    );
    expect(markdownAdapter.canHandle(input("x", "a.txt"))).toBe(false);
  });
  test("extracts trimmed markdown", async () => {
    const res = await markdownAdapter.extract(input("\n# Hi\n", "a.md"));
    expect(isOk(res)).toBe(true);
    if (isOk(res)) {
      expect(res.value.format).toBe("markdown");
      expect(res.value.content).toBe("# Hi");
    }
  });
  test("empty_content for whitespace-only", async () => {
    const res = await markdownAdapter.extract(input("   \n ", "a.md"));
    expect(isErr(res)).toBe(true);
    if (isErr(res)) expect(res.error.code).toBe("empty_content");
  });
});

describe("plaintextAdapter", () => {
  test("claims valid UTF-8 (last resort), not binary", () => {
    expect(plaintextAdapter.canHandle(input("hello", "x"))).toBe(true);
    expect(
      plaintextAdapter.canHandle(input(new Uint8Array([0x00, 0xff]), "x.bin")),
    ).toBe(false);
  });
  test("extracts plaintext", async () => {
    const res = await plaintextAdapter.extract(input("just text", "a.txt"));
    expect(isOk(res)).toBe(true);
    if (isOk(res)) {
      expect(res.value.format).toBe("plaintext");
      expect(res.value.content).toBe("just text");
    }
  });
});
