import { errAsync, type ResultAsync } from "@onrails/result";
import { anydocAdapter } from "./adapters/anydoc";
import { markdownAdapter } from "./adapters/markdown";
import { pdfAdapter } from "./adapters/pdf";
import { plaintextAdapter } from "./adapters/plaintext";
import {
  ExtractError,
  type ExtractedContent,
  type ExtractInput,
  type ExtractorAdapter,
} from "./port";

/**
 * Resolution order matters: PDF (magic bytes) and Markdown (extension) get
 * first refusal; anydoc claims the office/e-book formats it sniffs; plaintext
 * is the UTF-8 last resort. anydoc sits ahead of plaintext because RTF and the
 * OOXML text parts would otherwise decode as "valid UTF-8" and extract as
 * control-word soup. Adding a format = append its adapter here.
 */
export const defaultRegistry: readonly ExtractorAdapter[] = [
  pdfAdapter,
  markdownAdapter,
  anydocAdapter,
  plaintextAdapter,
];

export const selectExtractor = (
  input: ExtractInput,
  registry: readonly ExtractorAdapter[] = defaultRegistry,
): ExtractorAdapter | undefined =>
  registry.find((adapter) => adapter.canHandle(input));

/** Resolve an adapter and run it; no match is an `unsupported_format` error. */
export function extractContent(
  input: ExtractInput,
  registry: readonly ExtractorAdapter[] = defaultRegistry,
): ResultAsync<ExtractedContent, ExtractError> {
  const adapter = selectExtractor(input, registry);
  return adapter
    ? adapter.extract(input)
    : errAsync(
        new ExtractError(
          "unsupported_format",
          `No extractor handles ${input.filename} (${input.mimeType || "unknown type"})`,
        ),
      );
}
