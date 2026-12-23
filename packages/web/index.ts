import { mkdir } from "node:fs/promises";
import {
  errAsync,
  fromSafePromise,
  okAsync,
  ResultAsync,
} from "@onrails/result";
import {
  extractBytesIsolated,
  extractPdfText,
} from "@renkonos/content-extract";
import { createHttpClient, fromResult } from "@renkonos/core";
import {
  MAX_UPLOAD_BYTES,
  uploadStagingPath,
  uploadsDir,
} from "@renkonos/core/uploads";
import { WebFetchError } from "./errors";
import { distillHtmlIsolated } from "./html-isolated";
import {
  type AssertSafeUrlOptions,
  detectAllowedContentType,
  readBodyBytesWithLimit,
  readBodyWithLimit,
  resolveSafeTarget,
  type SafeTarget,
  type SupportedContentKind,
} from "./security";

export {
  categorizeFetchError,
  WEB_FETCH_ERROR_CODES,
  WEB_FETCH_ERROR_RETRYABLE,
  WebFetchError,
  type WebFetchErrorCode,
} from "./errors";
export {
  WebExtractorClient,
  type WebExtractorClientOptions,
  type WebFetcher,
} from "./extractor-client";

/**
 * Where the fetched PDF/Markdown bytes were staged so they can outlive
 * extraction (issue #196). Staged under `uploadsDir()` on the shared
 * `renkonos-home` volume; the ingestion service promotes the file to
 * `originals/<artifactId>.<ext>` once the artifact row lands. Absent for
 * HTML / plain-text responses (no original worth keeping) and when the
 * best-effort staging write failed.
 */
export type WebPageOriginal = {
  stagedPath: string;
  mimeType: "application/pdf" | "text/markdown";
};

export interface WebPageContent {
  url: string;
  title: string;
  content: string; // Markdown
  excerpt: string;
  byline: string;
  siteName: string;
  /**
   * Publication date as the page declares it (article:published_time,
   * JSON-LD datePublished), when Readability found one. Empty otherwise.
   * Ingest turns this into the artifact's event time (issue #250).
   */
  publishedTime?: string;
  original?: WebPageOriginal;
}

export type WebFetcherOptions = {
  /**
   * Cap on response body size in bytes. Defaults to {@link MAX_UPLOAD_BYTES}
   * (25 MiB). Streaming reader aborts as soon as the cap is exceeded.
   */
  maxBytes?: number;
  /**
   * Allow fetches to private / loopback / link-local addresses. Off by
   * default; `RENKONOS_ALLOW_PRIVATE_FETCH=1` flips it on at the env level
   * for local dev and integration tests against localhost.
   */
  allowPrivateAddresses?: boolean;
  /**
   * Injectable fetch implementation. Tests pass a stub returning canned
   * Responses; production gets `globalThis.fetch`.
   */
  fetchImpl?: typeof fetch;
  /** DNS resolver injection for tests; see security.ts. */
  lookup?: AssertSafeUrlOptions["lookup"];
  /** Injectable PDF parser for tests or alternate implementations. */
  pdfToText?: (bytes: Uint8Array) => Promise<string>;
};
type FetchOptions = { signal?: AbortSignal };

const DEFAULT_MAX_BYTES = MAX_UPLOAD_BYTES;
const MAX_REDIRECTS = 10;
/** Covers all hops, addresses and retries, which each have their own limit. */
const TOTAL_TIMEOUT_MS = 40_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const redirectLocation = (res: Response): string | null =>
  REDIRECT_STATUSES.has(res.status) ? res.headers.get("location") : null;

/** `url` with its host replaced by an address that passed the SSRF check. */
const withAddress = (url: URL, address: string): string => {
  const pinned = new URL(url);
  pinned.hostname = address.includes(":") ? `[${address}]` : address;
  return pinned.toString();
};

export class WebFetcherService {
  readonly #maxBytes: number;
  readonly #allowPrivateAddresses: boolean;
  readonly #http: ReturnType<typeof createHttpClient>;
  readonly #lookup?: AssertSafeUrlOptions["lookup"];
  readonly #pdfToText: (bytes: Uint8Array) => Promise<string>;

  constructor(options: WebFetcherOptions = {}) {
    this.#maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.#allowPrivateAddresses = options.allowPrivateAddresses ?? false;
    this.#http = createHttpClient({
      fetchImpl: options.fetchImpl,
      timeoutMs: 20_000,
      retry: { retries: 1, retryDelayMs: 250 },
    });
    this.#lookup = options.lookup;
    this.#pdfToText = options.pdfToText ?? extractPdfText;
  }

  /**
   * Fetches a URL and distills it into clean Markdown.
   *
   * Hardening (see security.ts for full threat model):
   *  - Scheme allowlist (http / https only)
   *  - SSRF guard via DNS resolution + private-IP block, on every redirect hop
   *  - Connection only to an address that passed the guard
   *  - Content-type allowlist (html, pdf, markdown, plain text, sniffed binary)
   *  - Streaming response read with a configurable byte cap
   *  - Charset-aware decode (Content-Type charset parameter, fallback UTF-8)
   *
   * `signal` propagates SSE / agent-step cancellations through to the
   * outbound request and stream reader.
   */
  fetch(
    url: string,
    options: FetchOptions = {},
  ): ResultAsync<WebPageContent, WebFetchError> {
    const normalizedUrl = normalizeRawSourceUrl(url);
    const deadline = AbortSignal.timeout(TOTAL_TIMEOUT_MS);
    const signal = options.signal
      ? AbortSignal.any([options.signal, deadline])
      : deadline;
    return this.#follow(normalizedUrl, signal).andThen(
      (res): ResultAsync<WebPageContent, WebFetchError> =>
        !res.ok
          ? errAsync(
              new WebFetchError(
                "fetch_failed",
                `HTTP error ${res.status} while fetching ${normalizedUrl}`,
                { retryable: true },
              ),
            )
          : fromResult(detectAllowedContentType(res)).flatMap((contentKind) =>
              this.#contentHandlers(normalizedUrl)[contentKind](res),
            ),
    );
  }

  /** Follows redirects by hand, so that each hop passes the SSRF guard. */
  #follow(
    url: string,
    signal: AbortSignal,
    redirectsLeft = MAX_REDIRECTS,
  ): ResultAsync<Response, WebFetchError> {
    return resolveSafeTarget(url, {
      allowPrivateAddresses: this.#allowPrivateAddresses,
      lookup: this.#lookup,
    })
      .andThen((target) => this.#connect(target, signal))
      .andThen((res): ResultAsync<Response, WebFetchError> => {
        const location = redirectLocation(res);
        if (!location) return okAsync(res);
        void res.body?.cancel();
        if (redirectsLeft === 0) {
          return errAsync(
            new WebFetchError("fetch_failed", `Too many redirects at ${url}`),
          );
        }
        // An unparseable Location goes through as it is; the guard rejects it.
        const next = URL.parse(location, url)?.toString() ?? location;
        return this.#follow(next, signal, redirectsLeft - 1);
      });
  }

  /** Requests one hop, trying each checked address until one answers. */
  #connect(
    { url, addresses }: SafeTarget,
    signal: AbortSignal,
  ): ResultAsync<Response, WebFetchError> {
    const [address, ...otherAddresses] = addresses;
    return this.#http
      .request(address ? withAddress(url, address) : url.toString(), {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (compatible; RenkonOS/0.1.0; +https://renkonos.ai)",
          Accept:
            "text/html,application/xhtml+xml,application/pdf,text/markdown,text/plain;q=0.8",
          ...(address ? { Host: url.host } : {}),
        },
        // The certificate must match the name, not the address. A pooled
        // connection to a shared address was checked against another name, so
        // do not reuse one.
        ...(address
          ? { tls: { serverName: url.hostname }, keepalive: false }
          : {}),
        throwHttpErrors: false,
        signal,
        redirect: "manual",
      })
      .mapErr(
        // Network errors (ECONNREFUSED, TLS, etc.) are transient → retryable.
        (e) =>
          new WebFetchError(
            "fetch_failed",
            `Failed to fetch URL ${url}: ${e.message}`,
            { retryable: true, cause: e },
          ),
      )
      .orElse((error) =>
        otherAddresses.length > 0 && !signal.aborted
          ? this.#connect({ url, addresses: otherAddresses }, signal)
          : errAsync(error),
      );
  }

  #contentHandlers(
    url: string,
  ): Record<
    SupportedContentKind,
    (res: Response) => ResultAsync<WebPageContent, WebFetchError>
  > {
    return {
      html: (res) =>
        readBodyWithLimit(res, this.#maxBytes).andThen((html) =>
          this.distill(html, url),
        ),
      pdf: (res) =>
        readBodyBytesWithLimit(res, this.#maxBytes).andThen((bytes) =>
          this.distillPdf(bytes, url).andThen((page) =>
            attachStagedOriginal(page, bytes, "application/pdf"),
          ),
        ),
      binary: (res) =>
        readBodyBytesWithLimit(res, this.#maxBytes).andThen((bytes) =>
          this.distillBinary(bytes, url).andThen((page) =>
            // Only PDFs sniffed out of octet-stream get an original; other
            // binaries that happen to extract have no viewer use case.
            hasPdfMagic(bytes)
              ? attachStagedOriginal(page, bytes, "application/pdf")
              : okAsync(page),
          ),
        ),
      text: (res) => {
        const isMarkdown = MARKDOWN_RESPONSE_TYPES.has(responseMime(res));
        return readBodyWithLimit(res, this.#maxBytes).andThen((text) => {
          const page = pageFromText(url, text.replace(/\r\n/g, "\n").trim());
          return isMarkdown
            ? attachStagedOriginal(
                page,
                new TextEncoder().encode(text),
                "text/markdown",
              )
            : okAsync(page);
        });
      },
    };
  }

  distillPdf(
    bytes: Uint8Array,
    url: string,
  ): ResultAsync<WebPageContent, WebFetchError> {
    if (this.#pdfToText !== extractPdfText) {
      return ResultAsync.fromPromise(
        this.#pdfToText(bytes),
        (e) =>
          new WebFetchError(
            "parse_failed",
            `Failed to parse PDF content from ${url}: ${e instanceof Error ? e.message : String(e)}`,
            { cause: e },
          ),
      ).andThen((text) => {
        const normalized = text.trim();
        return !normalized
          ? errAsync(
              new WebFetchError(
                "parse_failed",
                `PDF at ${url} has no extractable text content`,
              ),
            )
          : okAsync(pageFromText(url, normalized));
      });
    }
    return extractBytesIsolated(bytes, "application/pdf", url)
      .mapErr(
        (error) =>
          new WebFetchError(
            "parse_failed",
            `Failed to parse PDF content from ${url}: ${error.message}`,
            { cause: error },
          ),
      )
      .andThen((extracted) => {
        const normalized = extracted.content.trim();
        return !normalized
          ? errAsync(
              new WebFetchError(
                "parse_failed",
                `PDF at ${url} has no extractable text content`,
              ),
            )
          : okAsync(pageFromText(url, normalized));
      });
  }

  /**
   * Generic-binary responses (often a mislabeled PDF served as
   * `application/octet-stream`). Delegates detection + extraction to the
   * content-extract registry — magic-byte sniffing means a `%PDF-` body still
   * extracts even when the server lied about the type. Unknown binary is
   * rejected as `not_html`.
   */
  distillBinary(
    bytes: Uint8Array,
    url: string,
  ): ResultAsync<WebPageContent, WebFetchError> {
    return extractBytesIsolated(bytes, "application/octet-stream", url)
      .mapErr((error) =>
        error.code === "unsupported_format"
          ? new WebFetchError(
              "not_html",
              `Unsupported content at ${url}: ${error.message}`,
            )
          : new WebFetchError(
              "parse_failed",
              `Failed to extract content from ${url}: ${error.message}`,
              { cause: error },
            ),
      )
      .map((extracted) => pageFromText(url, extracted.content.trim()));
  }

  /**
   * Transforms raw HTML into distilled Markdown content via a subprocess.
   */
  distill(
    html: string,
    url: string,
  ): ResultAsync<WebPageContent, WebFetchError> {
    return distillHtmlIsolated(html, url);
  }
}

/** Title-less page content (pdf / binary / plain text) from extracted text. */
const MARKDOWN_RESPONSE_TYPES = new Set(["text/markdown", "text/x-markdown"]);

const responseMime = (res: Response): string =>
  res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";

const PDF_MAGIC = new TextEncoder().encode("%PDF-");
const hasPdfMagic = (bytes: Uint8Array): boolean =>
  bytes.length >= PDF_MAGIC.length &&
  PDF_MAGIC.every((byte, i) => bytes[i] === byte);

/**
 * Best-effort staging of the fetched original bytes under `uploadsDir()`
 * (shared volume; orphan-swept if never promoted). A write failure degrades
 * to a page without `original` rather than failing the fetch — persistence
 * of originals is strictly weaker than ingestion succeeding.
 */
function attachStagedOriginal(
  page: WebPageContent,
  bytes: Uint8Array,
  mimeType: WebPageOriginal["mimeType"],
): ResultAsync<WebPageContent, never> {
  const stagedPath = uploadStagingPath(crypto.randomUUID());
  return fromSafePromise(
    (async () => {
      try {
        await mkdir(uploadsDir(), { recursive: true });
        await Bun.write(stagedPath, bytes);
        return { ...page, original: { stagedPath, mimeType } };
      } catch {
        return page;
      }
    })(),
  );
}

function pageFromText(url: string, content: string): WebPageContent {
  return {
    url,
    title: titleFromUrl(url),
    content,
    excerpt: content.slice(0, 320),
    byline: "",
    siteName: "",
  };
}

/**
 * Rewrites well-known "viewer" URLs to their underlying raw-source
 * equivalents so the fetcher receives a `text/*` response instead of an
 * HTML viewer page. Currently handles GitHub blob URLs:
 *   github.com/<owner>/<repo>/blob/<ref>/<path>
 *     → raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>
 * Other URLs pass through untouched. Fragments and the `?plain=1` viewer
 * flag are dropped on the raw form (raw.githubusercontent.com ignores them).
 */
export function normalizeRawSourceUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return rawUrl;
  }
  if (
    parsed.hostname !== "github.com" &&
    parsed.hostname !== "www.github.com"
  ) {
    return rawUrl;
  }
  const segments = parsed.pathname.split("/").filter(Boolean);
  // [owner, repo, "blob", ref, ...path]
  if (segments.length < 5 || segments[2] !== "blob") return rawUrl;
  const [owner, repo, , ref, ...path] = segments;
  return `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path.join("/")}`;
}

function titleFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const last = parsed.pathname.split("/").filter(Boolean).at(-1);
    return last && last.length > 0 ? decodeURIComponent(last) : parsed.hostname;
  } catch {
    return "Untitled";
  }
}

export {
  type GithubHttpFileRef,
  type GithubHttpListingRef,
  githubHttpFileJobFields,
} from "./github-http-file";
export {
  listRepoFiles,
  parseGithubRepoUrl,
  type RepoEnumerationOptions,
  type RepoFile,
  type RepoListing,
} from "./github-repo";
export { distillHtmlIsolated } from "./html-isolated";
export { type MarkdownLink, parseMarkdownLinks } from "./parse-links";
export {
  DEFAULT_MAX_FILE_BYTES,
  isIngestibleBundleEntry,
  isIngestibleRepoFile,
} from "./repo-file-filter";
export {
  type CreateWebSearchProviderOptions,
  createWebSearchProvider,
  type WebSearchFreshness,
  type WebSearchHit,
  type WebSearchProvider,
  type WebSearchProviderName,
  type WebSearchQuery,
  type WebSearchResponse,
} from "./search";
export { assertSafeUrl } from "./security";
