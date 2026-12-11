import { join } from "node:path";
import { errAsync, type ResultAsync } from "@onrails/result";
import { logger, type Settings, tryAsync } from "@renkonos/core";
import { renkonosHome } from "@renkonos/core/uploads";
import { assertSafeUrl } from "@renkonos/web";
import type { Browser } from "puppeteer-core";
import { buildCdpEndpoint, CDP_MAX_RETRIES, CDP_RETRY_DELAY_MS } from "./cdp";
import { BrowserSession } from "./session";

/**
 * Owns the one Chromium the instance drives — the sidecar's, reached over CDP
 * when `browser.cdpEndpoint` is set, or a locally launched one — plus the
 * sessions opened against it.
 *
 * Acquisition is lazy either way: an instance where nobody drives a browser
 * never pays for one, and an instance with no Chromium reachable reports the
 * error on the first program that asks rather than failing at boot.
 */
export interface BrowserDriver {
  /** Existing session by name, or a freshly launched one. */
  session(name: string): ResultAsync<BrowserSession, Error>;
  /** SSRF check applied to every navigation target. */
  assertNavigable(url: string): ResultAsync<URL, Error>;
  close(name: string): ResultAsync<true, Error>;
  shutdown(): Promise<void>;
  readonly screenshotRoot: string;
}

/** Screenshots outlive the session so the caller can Read the frame after. */
const screenshotRootFor = (): string => join(renkonosHome(), "browser");

/** Mutable state one driver owns; passed to the helpers below explicitly. */
interface DriverState {
  config: Settings["browser"];
  sessions: Map<string, BrowserSession>;
  screenshotRoot: string;
  browser?: Promise<Browser>;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Connect to the sidecar's Chromium, retrying while it is still coming up.
 *
 * puppeteer rather than playwright deliberately: playwright's remote clients
 * cannot complete a WebSocket handshake under Bun (it rejects the server's
 * `101`), while puppeteer's `ws`-based client works. Same protocol, same
 * browser — only the client differs.
 */
const connect = async (state: DriverState): Promise<Browser> => {
  const puppeteer = await import("puppeteer-core");
  const browserWSEndpoint = buildCdpEndpoint(state.config);
  let lastError: unknown;
  for (let attempt = 1; attempt <= CDP_MAX_RETRIES; attempt++) {
    try {
      const browser = await puppeteer.connect({ browserWSEndpoint });
      logger.info({ attempt }, "browser connected to sidecar over CDP");
      return browser;
    } catch (error) {
      lastError = error;
      logger.warn(
        { attempt, err: error instanceof Error ? error.message : error },
        "browser CDP connect failed",
      );
      if (attempt < CDP_MAX_RETRIES) await sleep(CDP_RETRY_DELAY_MS);
    }
  }
  throw lastError;
};

/**
 * In-process Chromium, for a dev machine. `puppeteer-core` bundles no browser,
 * so this needs `browser.executablePath` (RENKONOS_BROWSER_EXECUTABLE) pointing
 * at a real one.
 */
const launchLocal = async (state: DriverState): Promise<Browser> => {
  const puppeteer = await import("puppeteer-core");
  return puppeteer.launch({
    headless: state.config.headless,
    ...(state.config.executablePath
      ? { executablePath: state.config.executablePath }
      : {}),
  });
};

/**
 * A configured `cdpEndpoint` wins: the app image ships no Chromium, and its
 * containers run as root, where Chromium refuses to sandbox at all — so
 * in-process launch is only ever the dev-machine path.
 */
const launch = (state: DriverState): Promise<Browser> => {
  // Same reset-on-reject treatment the sandbox runtime uses: a failed
  // acquisition (no Chromium installed, sidecar unreachable) must not wedge
  // every later call with a replayed rejection.
  if (state.browser === undefined) {
    const started =
      state.config.cdpEndpoint === undefined
        ? launchLocal(state)
        : connect(state);
    started.catch(() => {
      state.browser = undefined;
    });
    state.browser = started;
  }
  return state.browser;
};

const evictIdle = async (state: DriverState): Promise<void> => {
  const cutoff = Date.now() - state.config.idleTimeoutMs;
  for (const [name, session] of state.sessions) {
    if (session.lastUsed < cutoff) {
      state.sessions.delete(name);
      await session.close();
    }
  }
};

/** Oldest-first eviction; the pool bounds warm contexts, not concurrency. */
const evictOverflow = async (state: DriverState): Promise<void> => {
  while (state.sessions.size >= state.config.maxSessions) {
    const oldest = [...state.sessions.entries()].sort(
      ([, a], [, b]) => a.lastUsed - b.lastUsed,
    )[0];
    if (!oldest) return;
    state.sessions.delete(oldest[0]);
    await oldest[1].close();
  }
};

const open = async (
  state: DriverState,
  name: string,
): Promise<BrowserSession> => {
  await evictIdle(state);
  const existing = state.sessions.get(name);
  if (existing) return existing;

  await evictOverflow(state);
  const browser = await launch(state);
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const session = new BrowserSession(context, page, {
    name,
    navigationTimeoutMs: state.config.navigationTimeoutMs,
    screenshotDir: join(state.screenshotRoot, name),
  });
  state.sessions.set(name, session);
  logger.info({ session: name }, "browser session opened");
  return session;
};

const shutdown = async (state: DriverState): Promise<void> => {
  for (const [name, session] of state.sessions) {
    state.sessions.delete(name);
    await session.close();
  }
  const browser = await state.browser?.catch(() => undefined);
  // A sidecar's Chromium outlives us and serves the next process: disconnect
  // rather than close it. A locally launched one is ours to stop.
  if (browser) {
    await (state.config.cdpEndpoint === undefined
      ? browser.close()
      : browser.disconnect());
  }
  state.browser = undefined;
};

export function createBrowserDriver(settings: Settings): BrowserDriver {
  const state: DriverState = {
    config: settings.browser,
    sessions: new Map(),
    screenshotRoot: screenshotRootFor(),
  };

  return {
    screenshotRoot: state.screenshotRoot,
    session: (name) =>
      state.config.enabled
        ? tryAsync(open(state, name))
        : errAsync(new Error("browser driving is disabled on this instance")),
    // The browser is a fetcher like any other: without this a generated
    // program could walk the host's private network through the page.
    assertNavigable: (url) =>
      assertSafeUrl(url, {
        allowPrivateAddresses: settings.web.allowPrivateFetch,
      }).mapErr((error: Error): Error => error),
    close: (name) => {
      const session = state.sessions.get(name);
      if (!session) return tryAsync(Promise.resolve(true as const));
      state.sessions.delete(name);
      return session.close();
    },
    shutdown: () => shutdown(state),
  };
}
