import { describe, expect, test } from "bun:test";
import { isErr, isOk } from "@onrails/result";
import type { ExtractInput } from "../port";
import { extractContent, selectExtractor } from "../registry";
import { anydocAdapter, detectAnydocFormat } from "./anydoc";

/**
 * A minimal but real OOXML package ([Content_Types].xml + _rels/.rels +
 * word/document.xml) holding one heading and one paragraph. Inlined so the
 * spec stays self-contained and exercises anydoc's ZIP mimetype sniffing
 * rather than a filename hint.
 */
const DOCX_BASE64 =
  "UEsDBBQAAAAIAMCFDF26d6ScywAAAFMBAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbJWQvVLDQAyE" +
  "X+XmWiYnQ0HB2E4BtEDBC2jOsn3D/c1JCeHtkRNIQUcp7Wq/HfX7U4rmSI1DyYO9dZ3dj/37VyU2" +
  "qmQe7CpSHwDYr5SQXamUVZlLSyg6tgUq+g9cCO667h58yUJZdrJl2LF/ohkPUczzSdcXSqPI1jxe" +
  "jBtrsFhrDB5FdTjm6Q9l90Nwenn28Boq36jBwti/av0WJjJv2OQFk8bBZ2kTTMUfkiLcZvwXr8xz" +
  "8HS939JqK56YQ15SdFclYci/PeD8tvEbUEsDBAoAAAAAAMCFDF0AAAAAAAAAAAAAAAAGAAAAX3Jl" +
  "bHMvUEsDBBQAAAAIAMCFDF1fM5VSlQAAAAcBAAALAAAAX3JlbHMvLnJlbHONzzsOwjAMBuCrRD5A" +
  "nTIwoKZdWLoiLhAlblPRPOSE1+3JwEARA6N///osd8PDr+JGnJcYFLSNhKHvTrTqUoPslpRFbYSs" +
  "wJWSDojZOPI6NzFRqJspsteljjxj0uaiZ8KdlHvkTwO2phitAh5tC+L8TPSPHadpMXSM5uoplB8n" +
  "vhpV1jxTUXCPbNG+46aygH2Hmxf7F1BLAwQKAAAAAADAhQxdAAAAAAAAAAAAAAAABQAAAHdvcmQv" +
  "UEsDBBQAAAAIAMCFDF1iG50utQAAABsBAAARAAAAd29yZC9kb2N1bWVudC54bWxtT0kOgkAQ/Mpk" +
  "HkCDBw8E8OpR8QUjtEgyW3oaRn7vgNvFS1U6taSrOjyMFjNSGJ2tZZHl8tBUsexdNxm0LJJsQxlr" +
  "eWf2JUDo7mhUyJxHm7SbI6M4nTRAdNR7ch2GMNrBaNjl+R6MGq1cK6+uX1b2G5xoowsvGkUsZ6Vr" +
  "eUTVp2Qhoang69mAm/OkiJH0Ilr0jnh18Oajl/vb/Q60OKOdUAyEURQ74ZG6tCj7E4TPd/Bb3jwB" +
  "UEsBAh4DFAAAAAgAwIUMXbp3pJzLAAAAUwEAABMAAAAAAAAAAQAAAKSBAAAAAFtDb250ZW50X1R5" +
  "cGVzXS54bWxQSwECHgMKAAAAAADAhQxdAAAAAAAAAAAAAAAABgAAAAAAAAAAABAA7UH8AAAAX3Jl" +
  "bHMvUEsBAh4DFAAAAAgAwIUMXV8zlVKVAAAABwEAAAsAAAAAAAAAAQAAAKSBIAEAAF9yZWxzLy5y" +
  "ZWxzUEsBAh4DCgAAAAAAwIUMXQAAAAAAAAAAAAAAAAUAAAAAAAAAAAAQAO1B3gEAAHdvcmQvUEsB" +
  "Ah4DFAAAAAgAwIUMXWIbnS61AAAAGwEAABEAAAAAAAAAAQAAAKSBAQIAAHdvcmQvZG9jdW1lbnQu" +
  "eG1sUEsFBgAAAAAFAAUAIAEAAOUCAAAAAA==";

const docxBytes = (): Uint8Array =>
  Uint8Array.from(Buffer.from(DOCX_BASE64, "base64"));

const rtfBytes = (): Uint8Array =>
  new TextEncoder().encode(
    "{\\rtf1\\ansi\\deff0 {\\fonttbl{\\f0 Times;}}\\f0\\fs24 Revenue grew 12 percent.\\par}",
  );

const input = (
  bytes: Uint8Array,
  filename: string,
  mimeType = "",
): ExtractInput => ({
  bytes,
  filename,
  mimeType,
});

// `Format` is a const enum with no runtime object, so compare on the string.
const detected = (i: ExtractInput): string | null => detectAnydocFormat(i);

describe("detectAnydocFormat", () => {
  test("sniffs docx from bytes, ignoring a wrong filename", () => {
    expect(detected(input(docxBytes(), "mislabelled.txt"))).toBe("docx");
  });

  test("folds variant extensions onto the canonical format", () => {
    expect(detected(input(new Uint8Array(), "sheet.xlsx"))).toBe("xlsx");
    expect(detected(input(new Uint8Array(), "legacy.xlsb"))).toBe("xlsx");
    expect(detected(input(new Uint8Array(), "macro.docm"))).toBe("docx");
  });

  test("declines formats we extract elsewhere", () => {
    // PDF stays on pdf-parse, csv/txt stay on the plaintext adapter.
    expect(detectAnydocFormat(input(new Uint8Array(), "paper.pdf"))).toBeNull();
    expect(detectAnydocFormat(input(new Uint8Array(), "rows.csv"))).toBeNull();
    expect(detectAnydocFormat(input(new Uint8Array(), "notes.txt"))).toBeNull();
  });
});

describe("anydocAdapter", () => {
  test("converts docx to markdown", async () => {
    const r = await anydocAdapter.extract(input(docxBytes(), "report.docx"));
    expect(isOk(r)).toBe(true);
    if (isOk(r)) {
      expect(r.value.format).toBe("markdown");
      expect(r.value.content).toContain("Revenue grew 12 percent.");
    }
  });

  test("errors as extract_failed on a corrupt package", async () => {
    const corrupt = docxBytes().slice(0, 64);
    const r = await anydocAdapter.extract(input(corrupt, "report.docx"));
    expect(isErr(r)).toBe(true);
    if (isErr(r)) {
      expect(["extract_failed", "unsupported_format"]).toContain(r.error.code);
    }
  });
});

describe("registry integration", () => {
  test("anydoc wins RTF ahead of the plaintext fallback", async () => {
    const selected = selectExtractor(input(rtfBytes(), "memo.rtf"));
    expect(selected?.id).toBe("anydoc");

    const r = await extractContent(input(rtfBytes(), "memo.rtf"));
    expect(isOk(r)).toBe(true);
    // The plaintext fallback would have surfaced raw \rtf1 control words.
    if (isOk(r)) {
      expect(r.value.content).toBe("Revenue grew 12 percent.");
      expect(r.value.format).toBe("markdown");
    }
  });

  test("pdf and plaintext keep their formats", () => {
    expect(selectExtractor(input(new Uint8Array(), "rows.csv"))?.id).toBe(
      "plaintext",
    );
    expect(
      selectExtractor(input(new Uint8Array(), "paper.pdf", "application/pdf"))
        ?.id,
    ).toBe("pdf");
  });
});
