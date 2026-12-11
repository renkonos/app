import { match } from "@onrails/result";
import { logger } from "@renkonos/core";
import {
  categorizeFetchError,
  type WebFetchErrorCode,
  WebFetcherService,
  type WebPageContent,
} from "@renkonos/web";

/**
 * HTTP sidecar for `@renkonos/web` (Readability + Turndown pipeline).
 *
 * Isolates the JS-only, jsdom-heavy extraction behind a private-network
 * HTTP boundary so other processes can call it over HTTP instead of
 * running Readability/Turndown in-process.
 *
 * Surface:
 *   POST /extract  { url, options? } → 200 WebPageContent | 4xx/5xx ErrorBody
 *   GET  /health   → 200 "ok"
 *
 * Auth: every non-/health request must carry `X-Extractor-Token` matching
 * `WEB_EXTRACTOR_TOKEN`. Missing or wrong → 401 (no body leak).
 */

export interface ExtractRequestBody {
  url: string;
  options?: {
    allowPrivateAddresses?: boolean;
    maxBytes?: number;
  };
}

export interface ExtractErrorBody {
  error: {
    code: WebFetchErrorCode;
    message: string;
    retryable: boolean;
  };
}

const ERROR_STATUS: Record<WebFetchErrorCode, number> = {
  fetch_failed: 502,
  forbidden: 422,
  not_html: 422,
  oversize: 413,
  parse_failed: 422,
  unknown: 500,
};

export interface BuildAppOptions {
  fetcher?: WebFetcherService;
  /** Override token check; primarily for tests. Defaults to env. */
  expectedToken?: string;
}

export function buildApp(options: BuildAppOptions = {}): {
  fetch: (req: Request) => Promise<Response>;
} {
  const fetcher = options.fetcher ?? new WebFetcherService();
  const expectedToken =
    options.expectedToken ?? process.env.WEB_EXTRACTOR_TOKEN;

  if (!expectedToken) {
    throw new Error(
      "WEB_EXTRACTOR_TOKEN is required. Set it in env or pass `expectedToken` to buildApp.",
    );
  }

  return {
    async fetch(req: Request): Promise<Response> {
      const url = new URL(req.url);

      if (req.method === "GET" && url.pathname === "/health") {
        return new Response("ok", { status: 200 });
      }

      if (req.method !== "POST" || url.pathname !== "/extract") {
        return new Response("Not Found", { status: 404 });
      }

      const token = req.headers.get("x-extractor-token");
      if (!token || token !== expectedToken) {
        return new Response("Unauthorized", { status: 401 });
      }

      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return jsonError(400, "unknown", "invalid JSON body", false);
      }

      const parsed = parseExtractBody(body);
      if (!parsed) {
        return jsonError(
          400,
          "unknown",
          "request body must be { url: string, options?: {...} }",
          false,
        );
      }

      // Build a per-request fetcher when caller-supplied options override
      // the service defaults; otherwise reuse the shared one. This keeps
      // the common case allocation-free while still letting the dashboard
      // opt into local-dev SSRF bypass via `allowPrivateAddresses`.
      const effectiveFetcher = parsed.options
        ? new WebFetcherService(parsed.options)
        : fetcher;

      const result = await effectiveFetcher.fetch(parsed.url, {
        signal: req.signal,
      });

      return match(
        result,
        (page) => Response.json(page satisfies WebPageContent),
        (err) => {
          const cat = categorizeFetchError(err);
          return Response.json({ error: cat } satisfies ExtractErrorBody, {
            status: ERROR_STATUS[cat.code],
          });
        },
      );
    },
  };
}

function parseExtractBody(input: unknown): ExtractRequestBody | null {
  if (typeof input !== "object" || input === null) return null;
  const candidate = input as Record<string, unknown>;
  if (typeof candidate.url !== "string" || candidate.url.length === 0) {
    return null;
  }
  const options = candidate.options;
  if (options !== undefined) {
    if (typeof options !== "object" || options === null) return null;
    const o = options as Record<string, unknown>;
    if (
      o.allowPrivateAddresses !== undefined &&
      typeof o.allowPrivateAddresses !== "boolean"
    ) {
      return null;
    }
    if (o.maxBytes !== undefined && typeof o.maxBytes !== "number") return null;
  }
  return input as ExtractRequestBody;
}

function jsonError(
  status: number,
  code: WebFetchErrorCode,
  message: string,
  retryable: boolean,
): Response {
  return Response.json(
    { error: { code, message, retryable } } satisfies ExtractErrorBody,
    { status },
  );
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4862);
  const app = buildApp();
  const server = Bun.serve({ port, fetch: app.fetch });
  logger.info(
    { port: server.port, url: `http://localhost:${server.port}` },
    "web-extractor.started",
  );

  const stop = () => {
    logger.info("web-extractor.stopping");
    server.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
