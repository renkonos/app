import { describe, expect, test } from "bun:test";
import { isErr, isOk } from "@onrails/result";
import type { ExtractInput } from "../port";
import { extractPdfText, pdfAdapter } from "./pdf";

// A minimal valid single-page PDF whose text layer is "Hello PDF".
const MINIMAL_PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 44>>stream
BT /F1 18 Tf 20 100 Td (Hello PDF) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`;

const enc = new TextEncoder();
const input = (
  bytes: Uint8Array,
  filename = "doc.pdf",
  mimeType = "",
): ExtractInput => ({ bytes, filename, mimeType });

describe("pdfAdapter.canHandle", () => {
  test("claims %PDF- magic bytes regardless of name/mime", () => {
    expect(
      pdfAdapter.canHandle(input(enc.encode("%PDF-1.7..."), "x.bin")),
    ).toBe(true);
  });
  test("claims application/pdf mime", () => {
    expect(
      pdfAdapter.canHandle(
        input(new Uint8Array([1, 2]), "x", "application/pdf"),
      ),
    ).toBe(true);
  });
  test("does not claim plain text", () => {
    expect(pdfAdapter.canHandle(input(enc.encode("just text"), "x.txt"))).toBe(
      false,
    );
  });
});

describe("extractPdfText", () => {
  test("pulls the text layer and strips pdf-parse page markers", async () => {
    const text = await extractPdfText(enc.encode(MINIMAL_PDF));
    expect(text).toContain("Hello PDF");
    expect(text).not.toMatch(/--\s*\d+\s+of\s+\d+\s*--/);
  });
});

describe("pdfAdapter.extract", () => {
  test("returns plaintext content for a real PDF", async () => {
    const res = await pdfAdapter.extract(input(enc.encode(MINIMAL_PDF)));
    expect(isOk(res)).toBe(true);
    if (isOk(res)) {
      expect(res.value.format).toBe("plaintext");
      expect(res.value.content).toContain("Hello PDF");
    }
  });

  test("empty_content / extract_failed when the bytes are not a real PDF", async () => {
    // `%PDF-` magic claims it, but the body is junk → parser errors.
    const res = await pdfAdapter.extract(
      input(enc.encode("%PDF-1.4\ngarbage")),
    );
    expect(isErr(res)).toBe(true);
    if (isErr(res)) {
      expect(["empty_content", "extract_failed"]).toContain(res.error.code);
    }
  });
});
