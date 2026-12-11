import { describe, expect, test } from "bun:test";
import { isOk } from "@onrails/result";
import { unwrapOk } from "@renkonos/core";
import { WebFetcherService } from "@renkonos/web";
import { buildApp } from "./index";

const TOKEN = "test-token";

const mockHtml = `
  <!DOCTYPE html>
  <html>
    <head><title>Test Page</title></head>
    <body>
      <nav><ul><li>Home</li><li>About</li></ul></nav>
      <main>
        <h1>The Main Topic</h1>
        <p>This is the important content that we want to keep.</p>
        <p>Readability should find this and ignore the nav.</p>
      </main>
      <footer>Copyright 2026</footer>
    </body>
  </html>
`;

const htmlResponse = (html: string): Response =>
  new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

const makeFetcher = (): WebFetcherService =>
  new WebFetcherService({
    allowPrivateAddresses: true,
    fetchImpl: (async () => htmlResponse(mockHtml)) as unknown as typeof fetch,
  });

type FetchApp = {
  fetch: (req: Request) => Promise<Response>;
};

const postExtract = (
  app: FetchApp,
  body: unknown,
  headers: Record<string, string> = { "x-extractor-token": TOKEN },
): Promise<Response> =>
  app.fetch(
    new Request("http://localhost/extract", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );

describe("web-extractor", () => {
  // Two full extractions, each spawning a Bun subprocess for the isolated
  // Readability pass (packages/web/html-isolated.ts). ~1.5s on an idle
  // machine, but `bun run check` now runs six gates at once, and bun:test's
  // 5s default left only 3x headroom -- not enough once typecheck is
  // saturating the cores, which showed up as a timeout here rather than
  // anywhere the contention originated.
  test("/extract returns byte-equal output vs direct WebFetcherService call", async () => {
    const directFetcher = makeFetcher();
    const directResult = await directFetcher.fetch("https://example.com/a");
    expect(isOk(directResult)).toBe(true);
    const directPage = unwrapOk(directResult);

    const app = buildApp({
      fetcher: makeFetcher(),
      expectedToken: TOKEN,
    });
    const res = await postExtract(app, { url: "https://example.com/a" });
    expect(res.status).toBe(200);
    const servicePage = await res.json();

    expect(servicePage).toEqual(directPage);
  }, 30_000);

  test("missing token → 401", async () => {
    const app = buildApp({ fetcher: makeFetcher(), expectedToken: TOKEN });
    const res = await postExtract(app, { url: "https://example.com/" }, {});
    expect(res.status).toBe(401);
  });

  test("wrong token → 401", async () => {
    const app = buildApp({ fetcher: makeFetcher(), expectedToken: TOKEN });
    const res = await postExtract(
      app,
      { url: "https://example.com/" },
      { "x-extractor-token": "nope" },
    );
    expect(res.status).toBe(401);
  });

  test("invalid body → 400", async () => {
    const app = buildApp({ fetcher: makeFetcher(), expectedToken: TOKEN });
    const res = await postExtract(app, { not_url: 1 });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("unknown");
  });

  test("GET /health → 200 ok (no auth)", async () => {
    const app = buildApp({ fetcher: makeFetcher(), expectedToken: TOKEN });
    const res = await app.fetch(
      new Request("http://localhost/health", { method: "GET" }),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  test("unknown route → 404", async () => {
    const app = buildApp({ fetcher: makeFetcher(), expectedToken: TOKEN });
    const res = await app.fetch(
      new Request("http://localhost/elsewhere", { method: "POST" }),
    );
    expect(res.status).toBe(404);
  });

  test("buildApp throws when token unset and env empty", () => {
    const prev = process.env.WEB_EXTRACTOR_TOKEN;
    delete process.env.WEB_EXTRACTOR_TOKEN;
    try {
      expect(() => buildApp()).toThrow(/WEB_EXTRACTOR_TOKEN/);
    } finally {
      if (prev !== undefined) process.env.WEB_EXTRACTOR_TOKEN = prev;
    }
  });

  test("/extract surfaces parse_failed → 422 with structured body", async () => {
    const fetcher = new WebFetcherService({
      allowPrivateAddresses: true,
      fetchImpl: (async () =>
        htmlResponse("<html><body></body></html>")) as unknown as typeof fetch,
    });
    const app = buildApp({ fetcher, expectedToken: TOKEN });
    const res = await postExtract(app, { url: "https://example.com/empty" });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("parse_failed");
    // Same subprocess cost as the byte-equal test above, so the same headroom:
    // bun:test's 5s default is not a budget this test was ever meant to have.
  }, 30_000);
});
