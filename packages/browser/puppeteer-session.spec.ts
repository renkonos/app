import { describe, expect, test } from "bun:test";
import { isErr, isOk } from "@onrails/result";
import type { BrowserContext, Page } from "puppeteer-core";
import { PuppeteerSession } from "./puppeteer-session";
import type { ConsoleLine } from "./session";

type Handler = (payload: unknown) => void;

interface FakePageOptions {
  boundingBox?: { x: number; y: number; width: number; height: number } | null;
  pageText?: string;
}

/**
 * Structural stand-in for puppeteer's `Page`. The session's own logic — console
 * collapsing, the 0×0 guard, locator plumbing — is what these tests are about;
 * driving a real Chromium belongs in a smoke test.
 *
 * `locator()` returns a chainable stub because the session leans on puppeteer's
 * locator API: `setTimeout` for the per-action deadline, `waitHandle` for the
 * bounding box, `map().wait()` for scoped text.
 */
const fakePage = (options: FakePageOptions = {}) => {
  const handlers = new Map<string, Handler>();
  const boundingBox = async () =>
    options.boundingBox === undefined
      ? { x: 0, y: 0, width: 10, height: 10 }
      : options.boundingBox;
  const locator: Record<string, unknown> = {
    setTimeout: () => locator,
    wait: async () => options.pageText ?? "",
    waitHandle: async () => ({ boundingBox }),
    map: () => locator,
    click: async () => undefined,
    hover: async () => undefined,
    fill: async () => undefined,
  };
  const page = {
    setDefaultNavigationTimeout: () => undefined,
    setDefaultTimeout: () => undefined,
    on: (event: string, handler: Handler) => handlers.set(event, handler),
    url: () => "https://example.test/",
    title: async () => "Example",
    goto: async () => undefined,
    evaluate: async () => options.pageText ?? "",
    locator: () => locator,
  };
  return { page: page as unknown as Page, handlers };
};

const fakeContext = {
  close: async () => undefined,
} as unknown as BrowserContext;

const newSession = (options: FakePageOptions = {}) => {
  const { page, handlers } = fakePage(options);
  const session = new PuppeteerSession(fakeContext, page, {
    name: "test",
    navigationTimeoutMs: 1_000,
    screenshotDir: "/tmp/renkonos-browser-test",
  });
  const emitConsole = (type: string, text: string) =>
    handlers.get("console")?.({ type: () => type, text: () => text });
  const emitPageError = (message: string) =>
    handlers.get("pageerror")?.(new Error(message));
  return { session, emitConsole, emitPageError };
};

const consoleOf = async (
  session: PuppeteerSession,
  onlyErrors?: boolean,
): Promise<ConsoleLine[]> => {
  const result = await session.console(onlyErrors);
  if (!isOk(result)) throw result.error;
  return result.value;
};

describe("PuppeteerSession", () => {
  test("collapses consecutive identical console lines", async () => {
    const { session, emitConsole } = newSession();
    emitConsole("error", "boom");
    emitConsole("error", "boom");
    emitConsole("error", "boom");

    expect(await consoleOf(session)).toEqual([
      { type: "error", text: "boom", count: 3 },
    ]);
  });

  test("console() reports errors only unless asked for everything", async () => {
    const { session, emitConsole } = newSession();
    emitConsole("log", "chatter");
    emitConsole("error", "boom");

    expect((await consoleOf(session)).map((line) => line.text)).toEqual([
      "boom",
    ]);
    expect((await consoleOf(session, false)).map((line) => line.text)).toEqual([
      "chatter",
      "boom",
    ]);
  });

  test("an unhandled page error is recorded as a console error", async () => {
    const { session, emitPageError } = newSession();
    emitPageError("TypeError: x is not a function");

    expect(await consoleOf(session)).toEqual([
      { type: "error", text: "TypeError: x is not a function", count: 1 },
    ]);
  });

  test("waitFor rejects a match with no layout box", async () => {
    const { session } = newSession({ boundingBox: null });
    const result = await session.waitFor("sel=dialog");

    expect(isErr(result)).toBe(true);
    if (!isErr(result)) return;
    expect(result.error.message).toContain("0×0");
  });

  test("waitFor passes once the match has a painted box", async () => {
    const { session } = newSession();
    expect(isOk(await session.waitFor("text=Ready"))).toBe(true);
  });

  test("text() reads the located element, falling back to the body", async () => {
    const { session } = newSession({ pageText: "Hello" });
    const result = await session.text("sel=main");

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toBe("Hello");
  });

  test("a failed command comes back as an error value, not a throw", async () => {
    const { page, handlers } = fakePage();
    handlers.clear();
    const failing = {
      ...page,
      goto: async () => {
        throw new Error("net::ERR_CONNECTION_REFUSED");
      },
    } as unknown as Page;
    const session = new PuppeteerSession(fakeContext, failing, {
      name: "test",
      navigationTimeoutMs: 1_000,
      screenshotDir: "/tmp/renkonos-browser-test",
    });

    const result = await session.nav("http://localhost:1/");
    expect(isErr(result)).toBe(true);
  });
});
