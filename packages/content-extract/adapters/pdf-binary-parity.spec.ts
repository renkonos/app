import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractPdfText } from "./pdf";

// Multi-page PDF with text at distinct coordinates — exercises glyph positioning.
const POSITIONED_PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R 6 0 R]/Count 2>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 400]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 120>>stream
BT /F1 12 Tf 50 350 Td (Top-left alpha) Tj 0 -50 Td (Mid-left beta) Tj 200 100 Td (Bottom-right gamma) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
6 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 400]/Contents 7 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
7 0 obj<</Length 60>>stream
BT /F1 12 Tf 30 300 Td (Page-two delta) Tj ET
endstream endobj
trailer<</Root 1 0 R>>
%%EOF`;

describe("PDF text extraction with compiled DOMMatrix shim", () => {
  // Starts a Bun child: see the timeout note in ../isolated.spec.ts.
  test("matches native output for positioned multi-page text layers", async () => {
    const bytes = new TextEncoder().encode(POSITIONED_PDF);

    const dir = await mkdtemp(join(tmpdir(), "renkonos-pdf-parity-"));
    try {
      const pdfPath = join(dir, "positioned.pdf");
      await Bun.write(pdfPath, bytes);
      // pdf-parse mutates/consumes the Uint8Array — copy before extracting.
      const native = await extractPdfText(bytes.slice());

      const preload = new URL("../compiled-dom-preload.ts", import.meta.url)
        .pathname;
      const cli = new URL("../pdf-extract-stdout.ts", import.meta.url).pathname;
      const proc = Bun.spawn(["bun", "--preload", preload, cli, pdfPath], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const exitCode = await proc.exited;
      const stdout = await new Response(proc.stdout).text();
      const stderr = await new Response(proc.stderr).text();

      expect(exitCode).toBe(0);
      expect(stderr).toBe("");
      expect(stdout).toBe(native);
      expect(native).toContain("Top-left alpha");
      expect(native).toContain("Page-two delta");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
