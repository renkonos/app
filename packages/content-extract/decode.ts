import { err, isOk, ok, type Result } from "@onrails/result";
import { ExtractError } from "./port";

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** Decode bytes as strict UTF-8; an invalid sequence is a `decode_failed` error. */
export function decodeUtf8(bytes: Uint8Array): Result<string, ExtractError> {
  try {
    return ok(UTF8.decode(bytes));
  } catch {
    return err(
      new ExtractError("decode_failed", "File is not valid UTF-8 text"),
    );
  }
}

/** Cheap probe for the plaintext last-resort adapter. */
export const isProbablyText = (bytes: Uint8Array): boolean =>
  isOk(decodeUtf8(bytes));
