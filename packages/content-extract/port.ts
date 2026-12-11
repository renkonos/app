import { errAsync, okAsync, type ResultAsync } from "@onrails/result";

/** Shape of the extracted text — drives the resulting artifact's `type`. */
export type ExtractFormat = "markdown" | "plaintext";

export type ExtractInput = {
  bytes: Uint8Array;
  /** Browser-supplied MIME — advisory only; adapters sniff bytes/extension first. */
  mimeType: string;
  filename: string;
};

export type ExtractedContent = {
  content: string;
  format: ExtractFormat;
};

export type ExtractErrorCode =
  | "unsupported_format"
  | "decode_failed"
  | "empty_content"
  | "extract_failed";

/** Domain error so callers (worker, route) can branch on `code`. */
export class ExtractError extends Error {
  readonly code: ExtractErrorCode;

  constructor(code: ExtractErrorCode, message: string) {
    super(message);
    this.name = "ExtractError";
    this.code = code;
  }
}

/**
 * The port: bytes + identity in, extracted text out. Pure (no DB/network),
 * so every adapter is unit-testable in isolation.
 */
export type ContentExtractor = (
  input: ExtractInput,
) => ResultAsync<ExtractedContent, ExtractError>;

/** One adapter per source format. */
export type ExtractorAdapter = {
  id: string;
  canHandle: (input: ExtractInput) => boolean;
  extract: ContentExtractor;
};

/** True when `bytes` begins with the given magic-byte signature. */
export const startsWith = (
  bytes: Uint8Array,
  signature: readonly number[],
): boolean =>
  bytes.length < signature.length
    ? false
    : signature.every((byte, index) => bytes[index] === byte);

/**
 * Shared adapter tail: trim the extracted text and reject it as
 * `empty_content` when nothing remains.
 */
export const finalize = (
  text: string,
  format: ExtractFormat,
  emptyMessage = "File is empty",
): ResultAsync<ExtractedContent, ExtractError> => {
  const content = text.trim();
  return content.length > 0
    ? okAsync({ content, format })
    : errAsync(new ExtractError("empty_content", emptyMessage));
};
