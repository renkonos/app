import { fromResult } from "@onrails/result";
import { decodeUtf8 } from "../decode";
import { type ExtractorAdapter, finalize } from "../port";

const MARKDOWN_EXT = /\.(md|markdown|mdx)$/i;

export const markdownAdapter: ExtractorAdapter = {
  id: "markdown",
  canHandle: (input) =>
    MARKDOWN_EXT.test(input.filename) || input.mimeType === "text/markdown",
  extract: (input) =>
    fromResult(decodeUtf8(input.bytes)).andThen((text) =>
      finalize(text, "markdown"),
    ),
};
