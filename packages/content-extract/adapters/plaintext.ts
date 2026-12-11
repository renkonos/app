import { fromResult } from "@onrails/result";
import { decodeUtf8, isProbablyText } from "../decode";
import { type ExtractorAdapter, finalize } from "../port";

const TEXT_EXT = /\.(txt|text|log|csv|tsv)$/i;

/**
 * Last-resort adapter: claims any file that decodes as valid UTF-8 (or carries
 * a text-ish extension). Registered last so PDF/Markdown win first.
 */
export const plaintextAdapter: ExtractorAdapter = {
  id: "plaintext",
  canHandle: (input) =>
    TEXT_EXT.test(input.filename) ||
    input.mimeType.startsWith("text/") ||
    isProbablyText(input.bytes),
  extract: (input) =>
    fromResult(decodeUtf8(input.bytes)).andThen((text) =>
      finalize(text, "plaintext"),
    ),
};
