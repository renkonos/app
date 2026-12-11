import { V } from "@authaz/vorpal-ts/fn";
import { pipe } from "@onrails/result";

/**
 * Split a pasted block of text into candidate URLs. Accepts one-per-line as
 * well as comma/whitespace-separated entries, trims each, and drops blanks.
 * Final dedup + http(s) validation happens server-side in `dedupeUrls`; this
 * is only for the textarea → count/preview path, so it stays permissive.
 */
export const parseUrlLines = (text: string): string[] =>
  pipe(
    text.split(/[\s,]+/),
    V.map((token: string) => token.trim()),
    V.filter((token: string) => token.length > 0),
    (tokens: string[]) => V.distinct(tokens),
  );
