import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isErr, isOk } from "@onrails/result";
import { MAX_UPLOAD_BYTES } from "@renkonos/core/uploads";
import { normalizeRawSourceUrl, WebFetcherService } from "./index";

// Point staged-original writes at a throwaway home so tests never touch
// the developer's real ~/.renkonos.
const HOME_BEFORE = process.env.RENKONOS_HOME;
let testHome: string;
beforeAll(async () => {
  testHome = await mkdtemp(join(tmpdir(), "renkonos-web-spec-"));
  process.env.RENKONOS_HOME = testHome;
});
afterAll(async () => {
  await rm(testHome, { recursive: true, force: true });
  if (HOME_BEFORE === undefined) delete process.env.RENKONOS_HOME;
  else process.env.RENKONOS_HOME = HOME_BEFORE;
});

describe("WebFetcherService", () => {
  const service = new WebFetcherService();

  const mockHtml = `
    <!DOCTYPE html>
    <html>
      <head>
        <title>Test Page</title>
      </head>
      <body>
        <nav>
          <ul><li>Home</li><li>About</li></ul>
        </nav>
        <main>
          <h1>The Main Topic</h1>
          <p>This is the important content that we want to keep.</p>
          <p>Readability should find this and ignore the nav.</p>
        </main>
        <footer>
          Copyright 2026
        </footer>
      </body>
    </html>
  `;

  // distill() runs Readability in a spawned Bun subprocess
  // (html-isolated.ts), so the cost is process startup, not parsing. Same
  // reason as apps/web-extractor/index.spec.ts for not leaving this on the
  // 5s default: `bun run qa` runs this suite alongside typecheck.
  test("distill transforms HTML to clean Markdown", async () => {
    const result = await service.distill(mockHtml, "https://example.com");

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.title).toBe("Test Page");
      expect(result.value.content).toContain("# The Main Topic");
      expect(result.value.content).toContain("This is the important content");
      expect(result.value.content).not.toContain("Home");
      expect(result.value.content).not.toContain("Copyright");
    }
  }, 30_000);

  test("fetch handles text/markdown response", async () => {
    const markdown = "# Hello\n\nSome body text.";
    const serviceWithText = new WebFetcherService({
      fetchImpl: (async () =>
        new Response(markdown, {
          status: 200,
          headers: { "content-type": "text/markdown; charset=utf-8" },
        })) as unknown as typeof fetch,
    });

    const result = await serviceWithText.fetch("https://example.com/README.md");
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.title).toBe("README.md");
      expect(result.value.content).toBe(markdown);
      expect(result.value.excerpt).toContain("# Hello");
    }
  });

  test("fetch handles text/plain response", async () => {
    const body = "raw text content";
    const serviceWithText = new WebFetcherService({
      fetchImpl: (async () =>
        new Response(body, {
          status: 200,
          headers: { "content-type": "text/plain" },
        })) as unknown as typeof fetch,
    });

    const result = await serviceWithText.fetch("https://example.com/file.txt");
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.content).toBe(body);
    }
  });

  describe("normalizeRawSourceUrl", () => {
    test("rewrites github.com blob URLs to raw.githubusercontent.com", () => {
      expect(
        normalizeRawSourceUrl(
          "https://github.com/supermacro/neverthrow/blob/master/README.md",
        ),
      ).toBe(
        "https://raw.githubusercontent.com/supermacro/neverthrow/master/README.md",
      );
    });

    test("preserves nested paths under the ref", () => {
      expect(
        normalizeRawSourceUrl(
          "https://github.com/o/r/blob/main/docs/guide/intro.md",
        ),
      ).toBe("https://raw.githubusercontent.com/o/r/main/docs/guide/intro.md");
    });

    test("drops fragments and ?plain=1 (raw host ignores them)", () => {
      expect(
        normalizeRawSourceUrl(
          "https://github.com/o/r/blob/main/x.md?plain=1#L1-L10",
        ),
      ).toBe("https://raw.githubusercontent.com/o/r/main/x.md");
    });

    test("passes through non-blob github URLs", () => {
      const u = "https://github.com/o/r/tree/main/docs";
      expect(normalizeRawSourceUrl(u)).toBe(u);
    });

    test("passes through non-github URLs", () => {
      const u = "https://example.com/foo/blob/main/bar.md";
      expect(normalizeRawSourceUrl(u)).toBe(u);
    });

    test("passes through invalid URLs unchanged", () => {
      expect(normalizeRawSourceUrl("not a url")).toBe("not a url");
    });
  });

  test("fetch parses PDF content into WebPageContent", async () => {
    const serviceWithPdf = new WebFetcherService({
      fetchImpl: (async () =>
        new Response(new Uint8Array([37, 80, 68, 70]), {
          status: 200,
          headers: { "content-type": "application/pdf" },
        })) as unknown as typeof fetch,
      pdfToText: async () => "Hello from PDF\n\nSecond paragraph.",
    });

    const result = await serviceWithPdf.fetch("https://example.com/test.pdf");
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.title).toBe("test.pdf");
      expect(result.value.content).toContain("Hello from PDF");
      expect(result.value.excerpt).toContain("Hello from PDF");
    }
  });

  test("fetch accepts PDFs up to the upload size cap", async () => {
    const bytes = new Uint8Array(16 * 1024 * 1024);
    bytes[0] = 37;
    bytes[1] = 80;
    bytes[2] = 68;
    bytes[3] = 70;
    const serviceWithPdf = new WebFetcherService({
      fetchImpl: (async () =>
        new Response(bytes, {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-length": String(bytes.byteLength),
          },
        })) as unknown as typeof fetch,
      pdfToText: async () => "Large PDF body",
    });

    const result = await serviceWithPdf.fetch(
      "https://example.com/large-book.pdf",
    );
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.content).toBe("Large PDF body");
    }
  });

  test("fetch rejects PDFs above the upload size cap", async () => {
    const bytes = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    const serviceWithPdf = new WebFetcherService({
      fetchImpl: (async () =>
        new Response(bytes, {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-length": String(bytes.byteLength),
          },
        })) as unknown as typeof fetch,
    });

    const result = await serviceWithPdf.fetch(
      "https://example.com/too-large.pdf",
    );
    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.code).toBe("oversize");
    }
  });

  test("octet-stream body is byte-sniffed via the content-extract registry", async () => {
    const service = new WebFetcherService({
      fetchImpl: (async () =>
        new Response(new TextEncoder().encode("# Notes\n\nplain body"), {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        })) as unknown as typeof fetch,
    });

    const result = await service.fetch("https://example.com/mislabeled");
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.content).toContain("plain body");
      // Sniffed markdown out of octet-stream has no viewer use case.
      expect(result.value.original).toBeUndefined();
    }
  }, 30_000);

  describe("staged originals (#196)", () => {
    test("PDF responses stage the fetched bytes and report the path", async () => {
      const pdfBytes = new TextEncoder().encode("%PDF-1.7 fake body");
      const serviceWithPdf = new WebFetcherService({
        fetchImpl: (async () =>
          new Response(pdfBytes, {
            status: 200,
            headers: { "content-type": "application/pdf" },
          })) as unknown as typeof fetch,
        pdfToText: async () => "PDF text",
      });

      const result = await serviceWithPdf.fetch("https://example.com/doc.pdf");
      expect(isOk(result)).toBe(true);
      if (isOk(result)) {
        const original = result.value.original;
        expect(original?.mimeType).toBe("application/pdf");
        expect(original?.stagedPath).toStartWith(join(testHome, "uploads"));
        if (!original) throw new Error("expected original");
        const staged = await Bun.file(original.stagedPath).bytes();
        expect(staged).toEqual(pdfBytes);
      }
    });

    test("markdown responses stage the fetched text", async () => {
      const markdown = "# Staged\n\noriginal markdown";
      const serviceWithText = new WebFetcherService({
        fetchImpl: (async () =>
          new Response(markdown, {
            status: 200,
            headers: { "content-type": "text/markdown" },
          })) as unknown as typeof fetch,
      });

      const result = await serviceWithText.fetch(
        "https://example.com/notes.md",
      );
      expect(isOk(result)).toBe(true);
      if (isOk(result)) {
        const original = result.value.original;
        expect(original?.mimeType).toBe("text/markdown");
        if (!original) throw new Error("expected original");
        expect(await Bun.file(original.stagedPath).text()).toBe(markdown);
      }
    });

    test("plain-text responses stage nothing", async () => {
      const serviceWithText = new WebFetcherService({
        fetchImpl: (async () =>
          new Response("just text", {
            status: 200,
            headers: { "content-type": "text/plain" },
          })) as unknown as typeof fetch,
      });

      const result = await serviceWithText.fetch("https://example.com/a.txt");
      expect(isOk(result)).toBe(true);
      if (isOk(result)) {
        expect(result.value.original).toBeUndefined();
      }
    });
  });
});

describe("WebFetcherService redirects and address pinning", () => {
  type Call = { url: string; init: BunFetchRequestInit };
  type Reply = Response | Error;

  const PUBLIC = { address: "93.184.216.34", family: 4 };
  const redirectTo = (location: string) =>
    new Response(null, { status: 302, headers: { location } });
  const text = () =>
    new Response("body", { headers: { "content-type": "text/plain" } });

  const fetcher = (
    replies: Reply[],
    records: Record<string, (typeof PUBLIC)[]> = {},
  ) => {
    const calls: Call[] = [];
    const service = new WebFetcherService({
      lookup: async (host) => records[host] ?? [PUBLIC],
      fetchImpl: (async (url: string, init: BunFetchRequestInit) => {
        calls.push({ url, init });
        const reply = replies[calls.length - 1] ?? redirectTo("/again");
        if (reply instanceof Error) throw reply;
        return reply;
      }) as unknown as typeof fetch,
    });
    return { service, calls };
  };

  test.each([
    ["a private address", "http://127.0.0.1:6379/"],
    ["cloud metadata", "http://169.254.169.254/latest/meta-data"],
    ["a name with a private address", "http://internal.test/"],
    ["another scheme", "file:///etc/passwd"],
    ["an invalid URL", "http://"],
  ])("refuses a redirect to %s", async (_label, location) => {
    const { service, calls } = fetcher([redirectTo(location), text()], {
      "internal.test": [{ address: "10.0.0.5", family: 4 }],
    });

    const result = await service.fetch("https://example.test/");

    expect(isErr(result) && result.error.code).toBe("forbidden");
    expect(calls).toHaveLength(1);
  });

  test("follows public redirects on the checked address", async () => {
    const { service, calls } = fetcher([redirectTo("/next?a=1"), text()]);

    const result = await service.fetch("https://example.test:8443/start");

    expect(isOk(result)).toBe(true);
    expect(calls.map(({ url }) => url)).toEqual([
      "https://93.184.216.34:8443/start",
      "https://93.184.216.34:8443/next?a=1",
    ]);
    expect(calls[1]?.init).toMatchObject({
      headers: { Host: "example.test:8443" },
      tls: { serverName: "example.test" },
      redirect: "manual",
    });
  });

  test("tries IPv4 first, then the other checked addresses", async () => {
    const refused = () => new Error("ECONNREFUSED");
    // One retry per address, so the first address takes two replies.
    const { service, calls } = fetcher([refused(), refused(), text()], {
      "example.test": [{ address: "2606:4700::1", family: 6 }, PUBLIC],
    });

    const result = await service.fetch("http://example.test/");

    expect(isOk(result)).toBe(true);
    expect(calls.map(({ url }) => url)).toEqual([
      "http://93.184.216.34/",
      "http://93.184.216.34/",
      "http://[2606:4700::1]/",
    ]);
  });

  test("gives up on a redirect loop", async () => {
    const { service, calls } = fetcher([]);

    const result = await service.fetch("https://example.test/");

    expect(isErr(result) && result.error.message).toContain(
      "Too many redirects",
    );
    expect(calls).toHaveLength(11);
  });
});
