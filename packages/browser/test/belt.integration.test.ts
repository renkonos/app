import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isErr, isOk, type Result } from "@onrails/result";
import type { Settings } from "@renkonos/core";
import { BeltSession, type BeltSessionOptions } from "../belt-session";
import { createBrowserDriver } from "../driver";

/**
 * The belt backend against a real `belt webdriver` and Chromium (#438).
 * Skipped unless both are installed; `RENKONOS_BROWSER_BELT_PATH` and
 * `RENKONOS_BROWSER_EXECUTABLE` pick them as they do for the app.
 */

const beltPath = process.env.RENKONOS_BROWSER_BELT_PATH ?? "belt-webdriver";
const browserPath = process.env.RENKONOS_BROWSER_EXECUTABLE;
const browserFlags = browserPath ? ["--browser", browserPath] : [];

/** belt on PATH and able to launch a Chromium and load a page. */
const beltWorks = async (): Promise<boolean> => {
  if (Bun.which(beltPath) === null) return false;
  const probe = Bun.spawn(
    [beltPath, ...browserFlags, "data:text/html,ok", "title"],
    { stdout: "ignore", stderr: "ignore" },
  );
  return (await probe.exited) === 0;
};

const available = await beltWorks();

const unwrap = <T>(result: Result<T, Error>): T => {
  if (!isOk(result)) throw result.error;
  return result.value;
};

/** Processes whose argv mentions `needle`: belt, Chromium and its helpers. */
const processesWith = async (needle: string): Promise<string[]> => {
  const out = await Bun.$`pgrep -f ${needle}`.nothrow().quiet();
  return out.stdout.toString().split("\n").filter(Boolean);
};

/** Chromium takes a few hundred ms to exit after belt does. */
const waitGone = async (
  needle: string,
  timeoutMs: number,
): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await processesWith(needle)).length === 0) return true;
    await Bun.sleep(100);
  }
  return false;
};

const HTML = { "content-type": "text/html" };

/** Echoes the extra header back, so `setHeader` is visible on the page. */
const formPage = (
  req: Request,
): string => `<html><head><title>Form</title></head>
<body><main>
  <p id="hdr">${req.headers.get("x-renkonos") ?? "none"}</p>
  <input id="q">
  <textarea id="notes"></textarea>
  <button onclick="document.querySelector('#out').textContent = 'hi ' + document.querySelector('#q').value; console.error('boom')">Go</button>
  <p id="out"></p>
</main></body></html>`;

/** Mirrors belt's own test: the browser reaches it on loopback, belt's lookup fails. */
const PUBLIC_HOST = "public.test";

describe.skipIf(!available)("belt backend (real belt + Chromium)", () => {
  let server: ReturnType<typeof Bun.serve>;
  let secretHits = 0;
  let profileDir: string;

  const origin = (host: string): string => `http://${host}:${server.port}`;

  const start = (overrides: Partial<BeltSessionOptions> = {}): BeltSession =>
    unwrap(
      BeltSession.start({
        name: "integration",
        navigationTimeoutMs: 10_000,
        screenshotDir: join(profileDir, "shots"),
        command: [
          beltPath,
          "--user-data-dir",
          join(profileDir, crypto.randomUUID()),
          "--browser-arg",
          `--host-resolver-rules=MAP ${PUBLIC_HOST} 127.0.0.1`,
        ],
        ...(browserPath ? { browserPath } : {}),
        denyPrivate: true,
        ...overrides,
      }),
    );

  beforeAll(async () => {
    profileDir = await mkdtemp(join(tmpdir(), "renkonos-belt-it-"));
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      routes: {
        "/secret": () => {
          secretHits += 1;
          return new Response("secret");
        },
        "/redirect": () =>
          Response.redirect(`${origin("127.0.0.1")}/secret`, 302),
        "/img": () =>
          new Response(
            `<html><body><p>page</p><img src="${origin("127.0.0.1")}/secret"></body></html>`,
            { headers: HTML },
          ),
        "/form": (req) => new Response(formPage(req), { headers: HTML }),
      },
    });
  });

  afterAll(async () => {
    await server.stop(true);
    await rm(profileDir, { recursive: true, force: true });
  });

  describe("--deny-private", () => {
    test("control: without it, the redirect and the <img> reach loopback", async () => {
      secretHits = 0;
      const session = start({ denyPrivate: false });
      unwrap(await session.nav(`${origin(PUBLIC_HOST)}/redirect`));
      expect(secretHits).toBe(1);
      unwrap(await session.nav(`${origin(PUBLIC_HOST)}/img`));
      unwrap(await session.waitForHydration(200));
      expect(secretHits).toBe(2);
      await session.close();
    });

    test("blocks a redirect from a public host to 127.0.0.1", async () => {
      secretHits = 0;
      const session = start();
      const result = await session.nav(`${origin(PUBLIC_HOST)}/redirect`);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.message).toContain("blocked");
      expect(secretHits).toBe(0);
      await session.close();
    });

    test("blocks an <img> subresource on 127.0.0.1", async () => {
      secretHits = 0;
      const session = start();
      unwrap(await session.nav(`${origin(PUBLIC_HOST)}/img`));
      unwrap(await session.waitForHydration(200));
      expect(unwrap(await session.text("p"))).toBe("page");
      expect(secretHits).toBe(0);
      await session.close();
    });
  });

  test("--idle-timeout: belt exits and leaves no browser process", async () => {
    const userDataDir = join(profileDir, `idle-${crypto.randomUUID()}`);
    const session = start({
      idleTimeoutMs: 1_000,
      command: [beltPath, "--user-data-dir", userDataDir],
    });
    unwrap(await session.nav("data:text/html,<p>idle</p>"));
    expect((await processesWith(userDataDir)).length).toBeGreaterThan(1);

    for (let i = 0; i < 100 && !session.exited; i++) await Bun.sleep(100);
    expect(session.exited).toBe(true);
    expect(await waitGone(userDataDir, 5_000)).toBe(true);
    await session.close();
  }, 20_000);

  test("the driver runs what browser_run's SDK calls", async () => {
    const settings = {
      browser: {
        enabled: true,
        headless: true,
        backend: "belt",
        beltPath,
        ...(browserPath ? { executablePath: browserPath } : {}),
        idleTimeoutMs: 60_000,
        navigationTimeoutMs: 10_000,
      },
      // The page under test is on loopback; SSRF is covered above.
      web: { allowPrivateFetch: true },
    } as unknown as Settings;
    const driver = createBrowserDriver(settings);
    const session = unwrap(await driver.session("contract"));

    const page = `${origin("127.0.0.1")}/form`;
    unwrap(await session.addInitScript("window.__init = 'yes';"));
    unwrap(await session.setHeader("x-renkonos", "1"));
    expect(unwrap(await session.nav(page))).toBe(page);
    unwrap(await session.setCookie("k", "v", page));
    unwrap(await session.waitIdle());
    unwrap(await session.fill("#q", "ada"));
    // belt 0.19+ escapes line breaks, so they reach the page intact.
    unwrap(await session.fill("#notes", "one\ntwo"));
    unwrap(await session.evaluate("document.querySelector('#q').focus();"));
    unwrap(await session.type("!"));
    unwrap(await session.click("role=button:Go"));
    expect(unwrap(await session.text("#out"))).toBe("hi ada!");
    expect(
      unwrap(
        await session.evaluate(
          "const lines = `a\nb`;\nreturn [lines, document.querySelector('#notes').value];",
        ),
      ),
    ).toEqual(["a\nb", "one\ntwo"]);
    expect(unwrap(await session.text("#hdr"))).toBe("1");
    expect(unwrap(await session.title())).toBe("Form");
    expect(unwrap(await session.url())).toBe(page);
    expect(
      unwrap(
        await session.evaluate("return [window.__init, document.cookie];"),
      ),
    ).toEqual(["yes", "k=v"]);
    expect(unwrap(await session.html())).toContain('id="out"');

    const errors = unwrap(await session.console());
    expect(errors.map((line) => line.text)).toContain("boom");
    unwrap(await session.clearConsole());
    expect(unwrap(await session.console())).toEqual([]);

    const shot = unwrap(await session.screenshot("form"));
    expect(shot.bytes).toBeGreaterThan(0);
    await rm(shot.path, { force: true });

    await driver.shutdown();
    expect(session.exited).toBe(true);
  }, 30_000);
});
