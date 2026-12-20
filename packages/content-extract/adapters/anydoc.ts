import type { Format } from "@firecrawl/anydoc";
import { errAsync, fromPromise, isOk, trySync } from "@onrails/result";
import {
  ExtractError,
  type ExtractInput,
  type ExtractorAdapter,
  finalize,
} from "../port";

/**
 * Office / e-book formats anydoc converts to Markdown. Deliberately excludes
 * the formats we already own: `pdf` stays on pdf-parse, and `csv`/`txt` stay on
 * the plaintext adapter so their extracted shape doesn't change under existing
 * artifacts. Everything here is a format we previously rejected outright (or,
 * for RTF, "extracted" as raw control words via the UTF-8 fallback).
 *
 * Canonical `Format` values only — anydoc folds the variant extensions into
 * these (`.docm`→docx, `.xls`/`.xlsm`/`.xlsb`→xlsx, `.pps`/`.pot`→ppt, …).
 * Kept as strings because `Format` is a `const enum` with no runtime object.
 */
const SUPPORTED: ReadonlySet<string> = new Set([
  "doc",
  "docx",
  "ppt",
  "pptx",
  "xlsx",
  "odt",
  "ods",
  "odp",
  "rtf",
  "epub",
]);

type Anydoc = typeof import("@firecrawl/anydoc");

let anydoc: Anydoc | null | undefined;

/**
 * Loads anydoc on first use, not at import. It is a native addon: a binary
 * built without this platform's binding would otherwise crash on boot. When
 * the binding is missing, this adapter declines every file instead.
 */
function loadAnydoc(): Anydoc | null {
  if (anydoc !== undefined) return anydoc;
  const loaded = trySync((): Anydoc => require("@firecrawl/anydoc"));
  if (!isOk(loaded)) {
    console.warn(
      `anydoc unavailable, office formats disabled: ${loaded.error.message}`,
    );
  }
  anydoc = isOk(loaded) ? loaded.value : null;
  return anydoc;
}

/**
 * Bytes first (anydoc sniffs OLE stream names / ZIP mimetypes, so a mislabelled
 * upload still converts), extension second for the signature-less formats.
 */
export function detectAnydocFormat(input: ExtractInput): Format | null {
  const lib = loadAnydoc();
  if (!lib) return null;
  const sniffed = lib.formatFromBytes(input.bytes);
  if (sniffed && SUPPORTED.has(sniffed)) return sniffed;
  const byName = lib.formatFromPath(input.filename);
  return byName && SUPPORTED.has(byName) ? byName : null;
}

/** anydoc rejects with an Error carrying a `ConvertErrorCode` in `.code`. */
function toExtractError(cause: unknown, filename: string): ExtractError {
  const code = (cause as { code?: unknown })?.code;
  const message = cause instanceof Error ? cause.message : String(cause);
  return code === "unsupported"
    ? new ExtractError(
        "unsupported_format",
        `anydoc cannot convert ${filename}: ${message}`,
      )
    : new ExtractError(
        "extract_failed",
        `anydoc conversion failed for ${filename} (${String(code ?? "unknown")}): ${message}`,
      );
}

export const anydocAdapter: ExtractorAdapter = {
  id: "anydoc",
  canHandle: (input) => detectAnydocFormat(input) !== null,
  extract: (input) => {
    const lib = loadAnydoc();
    if (!lib) {
      return errAsync(
        new ExtractError(
          "unsupported_format",
          `anydoc is unavailable on this platform, so ${input.filename} cannot be converted`,
        ),
      );
    }
    return fromPromise(
      lib.toMarkdownBytes(input.bytes, detectAnydocFormat(input)),
      (cause) => toExtractError(cause, input.filename),
    ).andThen((markdown) =>
      finalize(
        markdown,
        "markdown",
        `${input.filename} converted to empty Markdown (it may contain only images — OCR is not supported)`,
      ),
    );
  },
};
