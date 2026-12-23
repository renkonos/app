import { lookup as dnsLookup } from "node:dns/promises";
import {
  err,
  errAsync,
  ok,
  okAsync,
  type Result,
  ResultAsync,
} from "@onrails/result";
import { asyncAfter, fromResult, trySync } from "@renkonos/core";
import ipaddr from "ipaddr.js";
import { WebFetchError } from "./errors";

/**
 * Hardening helpers for outbound web fetches: SSRF guard, content-type
 * allowlist, response-size cap, and a charset-aware decoder. Pulled into a
 * standalone module so they can be unit-tested without network access.
 *
 * Threat model: a user-supplied URL is fetched server-side and its body is
 * processed. Without these checks, attackers could:
 *  - target internal services (`http://127.0.0.1:6379`, cloud metadata at
 *    `http://169.254.169.254/...`) — see assertSafeUrl
 *  - exhaust memory by serving a 5 GB response — see readBodyWithLimit
 *  - poison the parser with a content-type spoof — see detectAllowedContentType
 *
 * A check of the first URL alone is not enough: a public page can redirect to
 * an internal one, and a domain can return a public IP for the check and a
 * private one for the request (DNS rebinding). `WebFetcherService` therefore
 * checks every redirect hop, and connects only to the addresses that
 * `resolveSafeTarget` checked.
 *
 * Every helper returns `Result` / `ResultAsync<…, WebFetchError>` — no
 * throws — so callers can compose them via `@onrails/result` chains
 * (`.flatMap` / `asyncAfter` / `fromResult`) without `try`/`catch` or
 * `ResultAsync.fromPromise` shims.
 */

type DnsAddressRecord = { address: string; family: number };
type StreamedBytes = { parts: Uint8Array[]; received: number };

export type AssertSafeUrlOptions = {
  /**
   * Bypass the private-address check. Useful for local dev and integration
   * tests that hit `http://127.0.0.1:<port>`. Production callers should
   * leave this off; the env var `RENKONOS_ALLOW_PRIVATE_FETCH=1` flips the
   * default in `WebFetcherService` when set.
   */
  allowPrivateAddresses?: boolean;
  /**
   * Injectable DNS resolver. Tests pass a stub returning `[{ address }]`
   * pairs; production passes nothing and falls back to `dns/promises.lookup`.
   */
  lookup?: (host: string) => Promise<DnsAddressRecord[]>;
};

export type SafeTarget = {
  url: URL;
  /**
   * The checked addresses, IPv4 first. Empty when the caller can connect to
   * `url` as it is: an IP literal, or private addresses are allowed.
   */
  addresses: readonly string[];
};

/**
 * Validates a URL for outbound fetching, and returns the addresses it was
 * checked against. Returns a `ResultAsync` so the caller can compose the check
 * into a chain without `try` / `catch`.
 *
 * Checks, in order:
 *   1. URL is parseable.
 *   2. Scheme is http or https.
 *   3. (unless allowed) hostname doesn't resolve to a private / loopback /
 *      link-local address. ALL resolved addresses are checked — a hostname
 *      with one public + one private IP is rejected (conservative).
 */
export const resolveSafeTarget = (
  rawUrl: string,
  options: AssertSafeUrlOptions = {},
): ResultAsync<SafeTarget, WebFetchError> =>
  asyncAfter(
    trySync(
      () => new URL(rawUrl),
      () => new WebFetchError("forbidden", `Invalid URL: ${rawUrl}`),
    ),
    (parsed): ResultAsync<SafeTarget, WebFetchError> => {
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return errAsync(
          new WebFetchError(
            "forbidden",
            `Disallowed scheme ${parsed.protocol} (expected http(s))`,
          ),
        );
      }
      if (options.allowPrivateAddresses) {
        return okAsync({ url: parsed, addresses: [] });
      }

      // URL keeps brackets around IPv6 literals (`[::1]`); classification
      // expects the bare address.
      const host = parsed.hostname.replace(/^\[|\]$/g, "");

      // If the hostname is already an IP literal, validate it directly
      // without a DNS round-trip.
      if (isIpLiteral(host)) {
        return isPrivateAddress(host)
          ? errAsync(
              new WebFetchError(
                "forbidden",
                `Refusing to fetch private address: ${host}`,
              ),
            )
          : okAsync({ url: parsed, addresses: [] });
      }

      return lookupPublicAddresses(host, options.lookup ?? defaultLookup).map(
        (addresses) => ({ url: parsed, addresses }),
      );
    },
  );

/** {@link resolveSafeTarget} for callers that only need the verdict. */
export const assertSafeUrl = (
  rawUrl: string,
  options: AssertSafeUrlOptions = {},
): ResultAsync<URL, WebFetchError> =>
  resolveSafeTarget(rawUrl, options).map(({ url }) => url);

// Resolvers often list IPv6 first on hosts without an IPv6 route, where each
// attempt would fail or time out before IPv4 gets its turn.
const ipv4First = (records: readonly DnsAddressRecord[]): string[] =>
  [...records]
    .sort((a, b) => a.family - b.family)
    .map(({ address }) => address);

/** Resolves `host`, and fails when any of its addresses is private. */
const lookupPublicAddresses = (
  host: string,
  lookup: NonNullable<AssertSafeUrlOptions["lookup"]>,
): ResultAsync<string[], WebFetchError> =>
  ResultAsync.fromPromise(
    lookup(host),
    (e) =>
      // DNS failure isn't user-input rejection — it's a transient (or
      // permanent) network issue. Classify as fetch_failed so the UI
      // shows a retry button.
      new WebFetchError(
        "fetch_failed",
        `DNS lookup failed for ${host}: ${e instanceof Error ? e.message : String(e)}`,
        { retryable: true, cause: e },
      ),
  ).andThen((addresses) => {
    if (addresses.length === 0) {
      return err(
        new WebFetchError("fetch_failed", `No DNS records for ${host}`, {
          retryable: true,
        }),
      );
    }
    const offender = addresses.find(({ address }) => isPrivateAddress(address));
    return offender
      ? err(
          new WebFetchError(
            "forbidden",
            `Refusing to fetch ${host}: resolves to private address ${offender.address}`,
          ),
        )
      : ok(ipv4First(addresses));
  });

const defaultLookup = (host: string): Promise<DnsAddressRecord[]> =>
  dnsLookup(host, { all: true });

export function isIpLiteral(host: string): boolean {
  // A colon can only appear in a hostname as part of an IPv6 literal, so treat
  // one as a literal even when unparseable — isPrivateAddress then fails closed
  // rather than sending garbage to the resolver.
  return host.includes(":") || ipaddr.isValid(host);
}

/**
 * True for anything we refuse to fetch. Only globally routable unicast is
 * allowed; every other range ipaddr.js knows about (loopback, link-local,
 * CGNAT, private, multicast, broadcast, reserved, benchmarking, 6to4, teredo,
 * NAT64, unique-local, …) is blocked, in both families. Unparseable input is
 * blocked too — fail closed.
 */
export function isPrivateAddress(addr: string): boolean {
  if (!ipaddr.isValid(addr)) return true;
  // `process` unwraps IPv4-mapped IPv6 (::ffff:a.b.c.d) to its IPv4 form so the
  // v4 ranges apply.
  const parsed = ipaddr.process(addr);
  if (parsed.kind() === "ipv4") return parsed.range() !== "unicast";
  const v6 = parsed as ipaddr.IPv6;
  const embedded = embeddedIpv4(v6);
  return embedded ? embedded.range() !== "unicast" : v6.range() !== "unicast";
}

/**
 * IPv4-compatible IPv6 (`::a.b.c.d`, 96 leading zero bits) — obsolete, but
 * still accepted by many stacks and NOT covered by ipaddr.js's special ranges,
 * so `::7f00:1` would otherwise classify as unicast. Returns the embedded IPv4
 * so it can be classified on the v4 ranges instead.
 */
function embeddedIpv4(addr: ipaddr.IPv6): ipaddr.IPv4 | null {
  const [hi, lo] = [addr.parts[6] ?? 0, addr.parts[7] ?? 0];
  const isIpv4Compatible =
    addr.parts.slice(0, 6).every((part) => part === 0) &&
    (hi !== 0 || lo !== 0);
  // `toIPv4Address` throws for anything that isn't ::ffff:-mapped, so pack the
  // low 32 bits ourselves.
  return isIpv4Compatible
    ? new ipaddr.IPv4([hi >> 8, hi & 0xff, lo >> 8, lo & 0xff])
    : null;
}

export type SupportedContentKind = "html" | "pdf" | "text" | "binary";

/** Allowed content-types for web extraction. */
const ALLOWED_CONTENT_TYPES = [
  "text/html",
  "application/xhtml+xml",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/x-markdown",
  // Generic binary — servers often mislabel PDFs this way; the `binary`
  // handler sniffs the bytes via the content-extract registry.
  "application/octet-stream",
] as const;
const ALLOWED_CONTENT_TYPES_SET = new Set<string>(ALLOWED_CONTENT_TYPES);

const TEXT_CONTENT_TYPES = new Set<string>([
  "text/plain",
  "text/markdown",
  "text/x-markdown",
]);

/**
 * Classifies a Response's `Content-Type` header against the extractor's
 * allowlist. Returns `Err(WebFetchError("not_html"))` when the type is
 * missing or unsupported.
 */
export function detectAllowedContentType(
  res: Response,
): Result<SupportedContentKind, WebFetchError> {
  const raw = res.headers.get("content-type");
  if (!raw) {
    return err(
      new WebFetchError("not_html", "Response has no content-type header"),
    );
  }
  // "text/html; charset=utf-8" -> "text/html"
  const mime = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!ALLOWED_CONTENT_TYPES_SET.has(mime)) {
    return err(
      new WebFetchError(
        "not_html",
        `Disallowed content-type ${mime || "(empty)"}; expected one of ${ALLOWED_CONTENT_TYPES.join(", ")}`,
      ),
    );
  }
  if (mime === "application/pdf") return ok("pdf");
  if (mime === "application/octet-stream") return ok("binary");
  if (TEXT_CONTENT_TYPES.has(mime)) return ok("text");
  return ok("html");
}

/**
 * Reads a Response body as a string, capping total bytes consumed (see
 * {@link readBodyBytesWithLimit}).
 *
 * Decoding: prefer the charset declared in `Content-Type`, fall back to
 * UTF-8. Best-effort; pages declaring charset only via `<meta>` and serving
 * non-UTF-8 bytes will mojibake. Acceptable for v1; document the limit.
 */
function textDecoderForCharset(charset: string | null): TextDecoder {
  const label = charset ?? "utf-8";
  // Bun types TextDecoder's label as Bun.Encoding, but Content-Type charsets
  // are arbitrary IANA labels — try the declared one and fall back to UTF-8.
  try {
    return new TextDecoder(label as Bun.Encoding, { fatal: false });
  } catch {
    return new TextDecoder("utf-8", { fatal: false });
  }
}

export function readBodyWithLimit(
  res: Response,
  maxBytes: number,
): ResultAsync<string, WebFetchError> {
  const charset = parseCharsetFromContentType(res.headers.get("content-type"));
  const decoder = textDecoderForCharset(charset);
  return readBodyBytesWithLimit(res, maxBytes).map((bytes) =>
    decoder.decode(bytes),
  );
}

/**
 * Reads a Response body, capping total bytes consumed. Rejects early on a
 * declared Content-Length over the cap, then streams so we don't buffer the
 * whole body before checking — aborts the stream as soon as the cap trips.
 */
export function readBodyBytesWithLimit(
  res: Response,
  maxBytes: number,
): ResultAsync<Uint8Array, WebFetchError> {
  return fromResult(checkDeclaredLengthWithinCap(res, maxBytes)).flatMap(() => {
    const reader = res.body?.getReader();
    if (!reader) {
      return ResultAsync.fromPromise(res.arrayBuffer(), toFetchFailedReadError)
        .map((buffer) => new Uint8Array(buffer))
        .andThen((bytes) =>
          bytes.byteLength > maxBytes
            ? err<Uint8Array, WebFetchError>(
                new WebFetchError(
                  "oversize",
                  `Response too large: ${bytes.byteLength} bytes (cap ${maxBytes})`,
                ),
              )
            : ok<Uint8Array, WebFetchError>(bytes),
        );
    }
    return readStreamChunksWithCap(
      reader as ReadableStreamDefaultReader<Uint8Array>,
      maxBytes,
    ).map(({ parts, received }) => {
      const merged = new Uint8Array(received);
      let offset = 0;
      for (const part of parts) {
        merged.set(part, offset);
        offset += part.byteLength;
      }
      return merged;
    });
  });
}

const toFetchFailedReadError = (e: unknown): WebFetchError =>
  new WebFetchError(
    "fetch_failed",
    `Failed to read response body: ${e instanceof Error ? e.message : String(e)}`,
    { retryable: true, cause: e },
  );

const checkDeclaredLengthWithinCap = (
  res: Response,
  maxBytes: number,
): Result<void, WebFetchError> => {
  const declared = res.headers.get("content-length");
  if (!declared) return ok(undefined);
  const n = Number(declared);
  return Number.isFinite(n) && n > maxBytes
    ? err(
        new WebFetchError(
          "oversize",
          `Response too large: declared ${n} bytes (cap ${maxBytes})`,
        ),
      )
    : ok(undefined);
};

function readStreamChunksWithCap(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
): ResultAsync<StreamedBytes, WebFetchError> {
  return ResultAsync.fromPromise(
    pumpStream(reader, maxBytes),
    // The pump itself doesn't throw; any rejection here means the
    // underlying reader rejected (network reset, unexpected close).
    // Surface as fetch_failed (transient).
    (e) =>
      new WebFetchError(
        "fetch_failed",
        `Stream read failed: ${e instanceof Error ? e.message : String(e)}`,
        { retryable: true, cause: e },
      ),
  ).andThen((outcome) =>
    outcome.kind === "overflow"
      ? err(
          new WebFetchError(
            "oversize",
            `Response too large: exceeded ${maxBytes} bytes mid-stream`,
          ),
        )
      : ok(outcome.bytes),
  );
}

type PumpOutcome =
  | { kind: "complete"; bytes: StreamedBytes }
  | { kind: "overflow" };

async function pumpStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
): Promise<PumpOutcome> {
  let received = 0;
  const parts: Uint8Array[] = [];
  let overflow = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel();
        overflow = true;
        break;
      }
      parts.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // already released
    }
  }
  return overflow
    ? { kind: "overflow" }
    : { kind: "complete", bytes: { parts, received } };
}

/** Extracts the `charset` parameter from a Content-Type header, or null. */
export function parseCharsetFromContentType(
  contentType: string | null,
): string | null {
  if (!contentType) return null;
  const match = contentType.match(/charset\s*=\s*"?([^";\s]+)"?/i);
  return match?.[1] ? match[1].toLowerCase() : null;
}
