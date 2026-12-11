import { describe, expect, test } from "bun:test";
import type { Result, ResultAsync } from "@onrails/result";
import { isErr, isOk } from "@onrails/result";
import { categorizeFetchError, WebFetchError } from "./errors";
import {
  assertSafeUrl,
  detectAllowedContentType,
  isPrivateAddress,
  parseCharsetFromContentType,
  readBodyBytesWithLimit,
  readBodyWithLimit,
} from "./security";

async function expectErrAsync(
  ra: ResultAsync<unknown, WebFetchError>,
): Promise<WebFetchError> {
  const r = await ra;
  if (!isErr(r)) throw new Error("expected Err");
  return r.error;
}

function expectErr(r: Result<unknown, WebFetchError>): WebFetchError {
  if (!isErr(r)) throw new Error("expected Err");
  return r.error;
}

describe("isPrivateAddress", () => {
  test.each([
    "127.0.0.1",
    "127.255.255.255",
    "10.0.0.1",
    "10.255.255.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.0.1",
    "192.168.255.255",
    "169.254.169.254", // cloud metadata
    "100.64.0.1", // CGNAT
    "0.0.0.0",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "fc00::1",
    "::ffff:127.0.0.1", // IPv4-mapped IPv6 loopback
    "::ffff:10.0.0.1",
    "0:0:0:0:0:0:0:1", // loopback, expanded form
    "::ffff:7f00:1", // IPv4-mapped loopback, hex-packed form
    "::7f00:1", // IPv4-compatible (obsolete) loopback
    "224.0.0.1", // multicast
    "255.255.255.255", // broadcast
    "192.0.2.1", // TEST-NET-1 (reserved)
    "198.18.0.1", // benchmarking
    "ff02::1", // IPv6 all-nodes multicast
    "2002:7f00:1::", // 6to4 encapsulating 127.0.0.1
    "64:ff9b::7f00:1", // NAT64 encapsulating 127.0.0.1
    "2001::1", // teredo
    "not-an-ip", // unparseable — fails closed
  ])("rejects %s", (addr) => {
    expect(isPrivateAddress(addr)).toBe(true);
  });

  test.each([
    "8.8.8.8",
    "1.1.1.1",
    "172.32.0.1", // just outside 172.16/12
    "192.169.0.1", // just outside 192.168/16
    "11.0.0.1", // just outside 10/8
    "2001:4860:4860::8888", // Google DNS IPv6
    "93.184.216.34",
  ])("accepts public %s", (addr) => {
    expect(isPrivateAddress(addr)).toBe(false);
  });
});

describe("assertSafeUrl", () => {
  // Stub lookup so tests don't hit real DNS.
  const stubLookup = (addresses: string[]) => async (_host: string) =>
    addresses.map((address) => ({
      address,
      family: address.includes(":") ? 6 : 4,
    }));

  test("rejects malformed URL", async () => {
    const e = await expectErrAsync(assertSafeUrl("not a url"));
    expect(e.message).toMatch(/Invalid URL/);
  });

  test("rejects non-http(s) schemes", async () => {
    expect(
      (await expectErrAsync(assertSafeUrl("ftp://example.com"))).message,
    ).toMatch(/Disallowed scheme/);
    expect(
      (await expectErrAsync(assertSafeUrl("file:///etc/passwd"))).message,
    ).toMatch(/Disallowed scheme/);
    expect(
      (await expectErrAsync(assertSafeUrl("javascript:alert(1)"))).message,
    ).toMatch(/Disallowed scheme/);
  });

  test("rejects IPv4 literals pointing at private space", async () => {
    expect(
      (await expectErrAsync(assertSafeUrl("http://127.0.0.1"))).message,
    ).toMatch(/private address/);
    expect(
      (
        await expectErrAsync(
          assertSafeUrl("http://169.254.169.254/latest/meta-data"),
        )
      ).message,
    ).toMatch(/private address/);
    expect(
      (await expectErrAsync(assertSafeUrl("http://10.0.0.1:6379"))).message,
    ).toMatch(/private address/);
  });

  test("rejects IPv6 loopback literal", async () => {
    expect(
      (await expectErrAsync(assertSafeUrl("http://[::1]"))).message,
    ).toMatch(/private address/);
  });

  test("accepts public IPv4 literal", async () => {
    const r = await assertSafeUrl("http://1.1.1.1");
    expect(isOk(r)).toBe(true);
    if (isOk(r)) expect(r.value.hostname).toBe("1.1.1.1");
  });

  test("rejects hostname resolving to a private IP", async () => {
    const e = await expectErrAsync(
      assertSafeUrl("https://internal.test", {
        lookup: stubLookup(["10.0.0.5"]),
      }),
    );
    expect(e.message).toMatch(/private address/);
  });

  test("rejects hostname with mixed public + private resolution (conservative)", async () => {
    const e = await expectErrAsync(
      assertSafeUrl("https://mixed.test", {
        lookup: stubLookup(["8.8.8.8", "192.168.0.1"]),
      }),
    );
    expect(e.message).toMatch(/private address/);
  });

  test("accepts hostname resolving entirely to public IPs", async () => {
    const r = await assertSafeUrl("https://public.test", {
      lookup: stubLookup(["8.8.8.8", "1.1.1.1"]),
    });
    expect(isOk(r)).toBe(true);
    if (isOk(r)) expect(r.value.hostname).toBe("public.test");
  });

  test("rejects when DNS returns no records", async () => {
    const e = await expectErrAsync(
      assertSafeUrl("https://nowhere.test", { lookup: async () => [] }),
    );
    expect(e.message).toMatch(/No DNS records/);
  });

  test("allowPrivateAddresses bypasses every IP check", async () => {
    const r = await assertSafeUrl("http://127.0.0.1:3000", {
      allowPrivateAddresses: true,
    });
    expect(isOk(r)).toBe(true);
    if (isOk(r)) expect(r.value.hostname).toBe("127.0.0.1");
  });
});

describe("detectAllowedContentType", () => {
  const res = (contentType: string | null): Response =>
    new Response("", {
      headers: contentType ? { "content-type": contentType } : {},
    });

  test("accepts text/html", () => {
    expect(isOk(detectAllowedContentType(res("text/html")))).toBe(true);
    expect(
      isOk(detectAllowedContentType(res("text/html; charset=utf-8"))),
    ).toBe(true);
    expect(
      isOk(detectAllowedContentType(res("TEXT/HTML; CHARSET=UTF-8"))),
    ).toBe(true);
  });

  test("accepts application/xhtml+xml", () => {
    expect(isOk(detectAllowedContentType(res("application/xhtml+xml")))).toBe(
      true,
    );
  });

  test("rejects JSON / images", () => {
    expect(
      expectErr(detectAllowedContentType(res("application/json"))).message,
    ).toMatch(/Disallowed content-type/);
    expect(
      expectErr(detectAllowedContentType(res("image/png"))).message,
    ).toMatch(/Disallowed content-type/);
  });

  test("classifies application/octet-stream as binary (byte-sniffed downstream)", () => {
    const result = detectAllowedContentType(res("application/octet-stream"));
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toBe("binary");
  });

  test("rejects missing content-type", () => {
    expect(expectErr(detectAllowedContentType(res(null))).message).toMatch(
      /no content-type/,
    );
  });

  test("classifies PDF as supported content kind", () => {
    const r = detectAllowedContentType(res("application/pdf"));
    expect(isOk(r)).toBe(true);
    if (isOk(r)) expect(r.value).toBe("pdf");
  });
});

describe("readBodyWithLimit", () => {
  test("rejects when Content-Length declares oversize", async () => {
    const res = new Response("hello", {
      headers: { "content-type": "text/html", "content-length": "1000000" },
    });
    const e = await expectErrAsync(readBodyWithLimit(res, 100));
    expect(e.message).toMatch(/declared 1000000/);
  });

  test("reads body under the cap", async () => {
    const html = "<html><body>tiny</body></html>";
    const res = new Response(html, {
      headers: { "content-type": "text/html" },
    });
    const r = await readBodyWithLimit(res, 1024);
    expect(isOk(r)).toBe(true);
    if (isOk(r)) expect(r.value).toBe(html);
  });

  test("aborts mid-stream when bytes exceed cap", async () => {
    const big = "a".repeat(10_000);
    const res = new Response(big, {
      // omit content-length so the streaming path engages
      headers: { "content-type": "text/html" },
    });
    const e = await expectErrAsync(readBodyWithLimit(res, 100));
    expect(e.message).toMatch(/exceeded 100 bytes/);
  });

  test("decodes using charset from Content-Type", async () => {
    // "café" in iso-8859-1 (Latin-1) encodes 'é' as 0xE9.
    const bytes = new Uint8Array([0x63, 0x61, 0x66, 0xe9]);
    const res = new Response(bytes, {
      headers: { "content-type": "text/html; charset=iso-8859-1" },
    });
    const r = await readBodyWithLimit(res, 1024);
    expect(isOk(r)).toBe(true);
    if (isOk(r)) expect(r.value).toBe("café");
  });
});

describe("readBodyBytesWithLimit", () => {
  test("reads bytes under the cap", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const res = new Response(bytes, {
      headers: { "content-type": "application/pdf" },
    });
    const r = await readBodyBytesWithLimit(res, 100);
    expect(isOk(r)).toBe(true);
    if (isOk(r)) expect([...r.value]).toEqual([1, 2, 3, 4]);
  });

  test("rejects oversized byte responses", async () => {
    const bytes = new Uint8Array(1024);
    const res = new Response(bytes, {
      headers: { "content-type": "application/pdf" },
    });
    const e = await expectErrAsync(readBodyBytesWithLimit(res, 100));
    expect(e.message).toMatch(/Response too large/);
  });
});

describe("typed errors", () => {
  test("assertSafeUrl returns WebFetchError with correct codes", async () => {
    expect((await expectErrAsync(assertSafeUrl("not a url"))).code).toBe(
      "forbidden",
    );
    expect(
      (await expectErrAsync(assertSafeUrl("ftp://example.com"))).code,
    ).toBe("forbidden");

    const privateIp = await expectErrAsync(assertSafeUrl("http://127.0.0.1"));
    expect(privateIp.code).toBe("forbidden");
    expect(privateIp.retryable).toBe(false);

    const noDns = await expectErrAsync(
      assertSafeUrl("https://nowhere.test", { lookup: async () => [] }),
    );
    expect(noDns.code).toBe("fetch_failed");
    expect(noDns.retryable).toBe(true);
  });

  test("detectAllowedContentType returns WebFetchError(not_html)", () => {
    const e = expectErr(
      detectAllowedContentType(
        new Response("", { headers: { "content-type": "image/png" } }),
      ),
    );
    expect(e).toBeInstanceOf(WebFetchError);
    expect(e.code).toBe("not_html");
  });

  test("readBodyWithLimit returns WebFetchError(oversize)", async () => {
    const big = "a".repeat(10_000);
    const res = new Response(big, {
      headers: { "content-type": "text/html" },
    });
    const e = await expectErrAsync(readBodyWithLimit(res, 100));
    expect(e).toBeInstanceOf(WebFetchError);
    expect(e.code).toBe("oversize");
  });

  test("categorizeFetchError preserves WebFetchError data", () => {
    const err = new WebFetchError("not_html", "boom", { retryable: false });
    const c = categorizeFetchError(err);
    expect(c).toEqual({ code: "not_html", message: "boom", retryable: false });
  });

  test("categorizeFetchError falls back to unknown for plain Errors", () => {
    const c = categorizeFetchError(new Error("oops"));
    expect(c.code).toBe("unknown");
    expect(c.retryable).toBe(false);
    expect(c.message).toBe("oops");
  });
});

describe("parseCharsetFromContentType", () => {
  test.each([
    ["text/html; charset=utf-8", "utf-8"],
    ["text/html;charset=UTF-8", "utf-8"],
    ['text/html; charset="windows-1252"', "windows-1252"],
    ["text/html", null],
    [null, null],
  ])("%p -> %p", (input, expected) => {
    expect(parseCharsetFromContentType(input)).toBe(expected);
  });
});
