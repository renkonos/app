import { fromPromise } from "@onrails/result";
import { PDFParse } from "pdf-parse";
import {
  ExtractError,
  type ExtractorAdapter,
  finalize,
  startsWith,
} from "../port";

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // "%PDF-"

/**
 * Extract the text layer of a PDF. Migrated out of `@renkonos/web` so the
 * fetch path and the upload path share one implementation.
 */
export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const parser = new PDFParse({ data: bytes });
  try {
    const parsed = await parser.getText();
    return stripPdfPageMarkers(parsed.text ?? "");
  } finally {
    await parser.destroy();
  }
}

/**
 * pdf-parse inserts `-- N of M --` page-divider lines into the extracted text.
 * They're noise for chunking/embeddings, so strip them and collapse the blank
 * lines they leave behind. Shared by every PDF consumer (web fetch + upload).
 */
export function stripPdfPageMarkers(text: string): string {
  return text
    .replace(/^[ \t]*--\s*\d+\s+of\s+\d+\s*--[ \t]*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export const pdfAdapter: ExtractorAdapter = {
  id: "pdf",
  canHandle: (input) =>
    startsWith(input.bytes, PDF_MAGIC) || input.mimeType === "application/pdf",
  extract: (input) =>
    fromPromise(
      extractPdfText(input.bytes),
      (cause) =>
        new ExtractError(
          "extract_failed",
          `PDF text extraction failed: ${String(cause)}`,
        ),
    ).andThen((text) =>
      finalize(
        text,
        "plaintext",
        "PDF has no extractable text (it may be scanned images — OCR is not supported)",
      ),
    ),
};
