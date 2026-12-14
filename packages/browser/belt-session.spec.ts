import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { isErr, isOk, type Result } from "@onrails/result";
import { BeltSession, type BeltSessionOptions } from "./belt-session";

const options = (
  overrides: Partial<BeltSessionOptions> = {},
): BeltSessionOptions => ({
  name: "test",
  navigationTimeoutMs: 1_000,
  screenshotDir: "/tmp/renkonos-belt-test",
  command: [
    process.execPath,
    join(import.meta.dir, "test/fixtures/fake-belt.ts"),
  ],
  denyPrivate: true,
  ...overrides,
});

const unwrap = <T>(result: Result<T, Error>): T => {
  if (!isOk(result)) throw result.error;
  return result.value;
};

const start = (overrides?: Partial<BeltSessionOptions>): BeltSession =>
  unwrap(BeltSession.start(options(overrides)));

describe("BeltSession", () => {
  test("passes timeout, browser, deny-private and idle flags to belt", async () => {
    const session = start({ browserPath: "/bin/chrome", idleTimeoutMs: 5_000 });
    const argv = JSON.parse(unwrap(await session.url())) as string[];
    expect(argv).toEqual(
      expect.arrayContaining([
        "--timeout",
        "1000ms",
        "--browser",
        "/bin/chrome",
        "--deny-private",
        "--idle-timeout",
        "5000ms",
        "--json",
      ]),
    );
    await session.close();
  });

  test("quotes arguments and escapes line breaks in JS", async () => {
    const session = start();
    expect(unwrap(await session.nav("https://a.test/x?y=1"))).toBe(
      "https://a.test/x?y=1",
    );
    expect(unwrap(await session.evaluate('const a = "b";\nreturn a;'))).toBe(
      '"(() => { const a = \\"b\\";\\nreturn a; })()"',
    );
    expect(unwrap(await session.waitForHydration(200))).toBe(true);
    await session.close();
  });

  test("an err line becomes an Err, and the session keeps working", async () => {
    const session = start();
    const result = await session.click("text=Nope");
    expect(isErr(result) && result.error.message).toBe(
      "no element matched text=Nope",
    );
    expect(isOk(await session.title())).toBe(true);
    await session.close();
  });

  test("keeps a multi-line text value", async () => {
    const session = start();
    expect(unwrap(await session.text())).toBe("line1\nline2");
    await session.close();
  });

  test("maps, collapses and filters console entries", async () => {
    const session = start();
    expect(unwrap(await session.console())).toEqual([
      { type: "error", text: "e", count: 2 },
      { type: "error", text: "Error: late at x", count: 1 },
    ]);
    expect(
      unwrap(await session.console(false)).map((line) => line.type),
    ).toEqual(["log", "warn", "error", "error"]);
    await session.close();
  });

  test("screenshot reports our path, belt's bytes and the blank warning", async () => {
    const session = start();
    expect(unwrap(await session.screenshot("home"))).toEqual({
      path: "/tmp/renkonos-belt-test/01-home.png",
      bytes: 2667,
      blank: true,
    });
    await session.close();
  });

  test("a crash mid-command fails that command and every later one", async () => {
    const session = start();
    const crashed = await session.press("Enter");
    expect(isErr(crashed) && crashed.error.message).toBe(
      "belt exited (code 3): chrome crashed",
    );
    expect(session.exited).toBe(true);
    expect(isErr(await session.url())).toBe(true);
    expect(isOk(await session.close())).toBe(true);
  });

  test("a missing belt executable is an Err, not a throw", () => {
    const result = BeltSession.start(
      options({ command: ["/nonexistent/belt"] }),
    );
    expect(isErr(result) && result.error.message).toContain(
      "could not start belt",
    );
  });
});
