import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { isErr, isOk, type Result } from "@onrails/result";
import {
  type BrowserBackend,
  resolveBrowserBackend,
  type Settings,
} from "@renkonos/core";
import { createBrowserDriver, resolveMaxSessions } from "./driver";
import type { BrowserSession } from "./session";

const fakeBelt = join(import.meta.dir, "test/fixtures/fake-belt.ts");

const settingsWith = (browser: Partial<Settings["browser"]> = {}): Settings =>
  ({
    browser: {
      enabled: true,
      headless: true,
      backend: "belt",
      beltPath: fakeBelt,
      idleTimeoutMs: 60_000,
      navigationTimeoutMs: 1_000,
      ...browser,
    },
    web: { allowPrivateFetch: false },
  }) as unknown as Settings;

const unwrap = <T>(result: Result<T, Error>): T => {
  if (!isOk(result)) throw result.error;
  return result.value;
};

const waitExited = async (session: BrowserSession): Promise<boolean> => {
  for (let i = 0; i < 100 && !session.exited; i++) await Bun.sleep(20);
  return session.exited;
};

describe("resolveBrowserBackend", () => {
  test.each([
    [{}, "belt"],
    [{ cdpEndpoint: "ws://browser:3000" }, "cdp"],
    [{ backend: "belt" as const, cdpEndpoint: "ws://browser:3000" }, "belt"],
    [{ backend: "cdp" as const }, "cdp"],
  ] as const)("%j → %s", (config, expected: BrowserBackend) => {
    expect(resolveBrowserBackend(config)).toBe(expected);
  });
});

test("resolveMaxSessions defaults to 1 for belt and 4 for cdp", () => {
  expect(resolveMaxSessions({}, "belt")).toBe(1);
  expect(resolveMaxSessions({}, "cdp")).toBe(4);
  expect(resolveMaxSessions({ maxSessions: 3 }, "belt")).toBe(3);
});

describe("createBrowserDriver on the belt backend", () => {
  test("reuses a session by name and evicts the oldest past the cap", async () => {
    const driver = createBrowserDriver(settingsWith());
    const a = unwrap(await driver.session("a"));
    expect(unwrap(await driver.session("a"))).toBe(a);

    const b = unwrap(await driver.session("b"));
    expect(b).not.toBe(a);
    expect(await waitExited(a)).toBe(true);
    await driver.shutdown();
    expect(await waitExited(b)).toBe(true);
  });

  test("drops a session whose belt died and starts a fresh one", async () => {
    const driver = createBrowserDriver(settingsWith({ maxSessions: 2 }));
    const first = unwrap(await driver.session("a"));
    expect(isErr(await first.press("Enter"))).toBe(true);
    const second = unwrap(await driver.session("a"));
    expect(second).not.toBe(first);
    expect(isOk(await second.title())).toBe(true);
    await driver.shutdown();
  });

  test("passes deny-private unless private fetch is allowed", async () => {
    const argvOf = async (settings: Settings): Promise<string[]> => {
      const driver = createBrowserDriver(settings);
      const session = unwrap(await driver.session("a"));
      const argv = JSON.parse(unwrap(await session.url())) as string[];
      await driver.shutdown();
      return argv;
    };
    expect(await argvOf(settingsWith())).toContain("--deny-private");
    const open = settingsWith();
    open.web.allowPrivateFetch = true;
    expect(await argvOf(open)).not.toContain("--deny-private");
  });

  test("a missing belt is an Err with an install hint", async () => {
    const driver = createBrowserDriver(
      settingsWith({ beltPath: "/nonexistent/belt" }),
    );
    const result = await driver.session("a");
    expect(isErr(result) && result.error.message).toContain(
      "RENKONOS_BROWSER_BELT_PATH",
    );
  });

  test("the cdp backend without an endpoint fails at once", async () => {
    const driver = createBrowserDriver(settingsWith({ backend: "cdp" }));
    const result = await driver.session("a");
    expect(isErr(result) && result.error.message).toContain(
      "RENKONOS_BROWSER_CDP_ENDPOINT",
    );
  });
});
