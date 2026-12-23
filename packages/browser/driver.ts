import { join } from "node:path";
import { errAsync, isErr, type ResultAsync } from "@onrails/result";
import {
  type BrowserBackend,
  logger,
  resolveBrowserBackend,
  type Settings,
  tryAsync,
} from "@renkonos/core";
import { renkonosHome } from "@renkonos/core/uploads";
import { assertSafeUrl } from "@renkonos/web";
import type { Browser } from "puppeteer-core";
import { BeltSession } from "./belt-session";
import { buildCdpEndpoint, CDP_MAX_RETRIES, CDP_RETRY_DELAY_MS } from "./cdp";
import { PuppeteerSession } from "./puppeteer-session";
import { guardRequests } from "./request-guard";
import type { BrowserSession } from "./session";

/**
 * Owns the sessions an instance drives, on one of two backends (#438):
 *
 * - `belt`: one `belt webdriver` process, so one Chromium, per session.
 *   Nothing runs while no session is open.
 * - `cdp`: browser contexts on the sidecar's shared Chromium, over CDP.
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

type BrowserConfig = Settings["browser"];

/** A belt session is a whole Chromium, a cdp one a ~100MB context. */
export const resolveMaxSessions = (
  config: Pick<BrowserConfig, "maxSessions">,
  backend: BrowserBackend,
): number => config.maxSessions ?? (backend === "belt" ? 1 : 4);

/** Screenshots outlive the session so the caller can Read the frame after. */
const screenshotRootFor = (): string => join(renkonosHome(), "browser");

/** Mutable state one driver owns; passed to the helpers below explicitly. */
interface DriverState {
  config: BrowserConfig;
  backend: BrowserBackend;
  maxSessions: number;
  denyPrivate: boolean;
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

const sidecar = (state: DriverState): Promise<Browser> => {
  // Same reset-on-reject treatment the sandbox runtime uses: a failed
  // acquisition (sidecar unreachable) must not wedge every later call with a
  // replayed rejection.
  if (state.config.cdpEndpoint === undefined) {
    return Promise.reject(
      new Error(
        "browser backend is cdp but RENKONOS_BROWSER_CDP_ENDPOINT is not set",
      ),
    );
  }
  if (state.browser === undefined) {
    const started = connect(state);
    started.catch(() => {
      state.browser = undefined;
    });
    state.browser = started;
  }
  return state.browser;
};

const openCdp = async (
  state: DriverState,
  name: string,
): Promise<BrowserSession> => {
  const browser = await sidecar(state);
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  if (state.denyPrivate) {
    await guardRequests(page, (url) =>
      assertSafeUrl(url).mapErr((error): Error => error),
    );
  }
  return new PuppeteerSession(context, page, {
    name,
    navigationTimeoutMs: state.config.navigationTimeoutMs,
    screenshotDir: join(state.screenshotRoot, name),
  });
};

const openBelt = (state: DriverState, name: string): BrowserSession => {
  const started = BeltSession.start({
    name,
    navigationTimeoutMs: state.config.navigationTimeoutMs,
    screenshotDir: join(state.screenshotRoot, name),
    command: [state.config.beltPath],
    ...(state.config.executablePath
      ? { browserPath: state.config.executablePath }
      : {}),
    headed: !state.config.headless,
    denyPrivate: state.denyPrivate,
    // Backstop only: if this process dies without closing the session, belt
    // and its Chromium still exit on their own.
    idleTimeoutMs: state.config.idleTimeoutMs,
  });
  if (isErr(started)) {
    throw new Error(
      `${started.error.message} — install belt, or set RENKONOS_BROWSER_BELT_PATH`,
    );
  }
  return started.value;
};

const closeQuietly = async (session: BrowserSession): Promise<void> => {
  await session.close().match(
    () => undefined,
    (error) =>
      logger.warn(
        { session: session.name, err: error.message },
        "browser session close failed",
      ),
  );
};

/** Drops sessions left idle, and any whose page or process has died. */
const evictStale = async (state: DriverState): Promise<void> => {
  const cutoff = Date.now() - state.config.idleTimeoutMs;
  for (const [name, session] of state.sessions) {
    if (session.exited || session.lastUsed < cutoff) {
      state.sessions.delete(name);
      await closeQuietly(session);
    }
  }
};

/** Oldest-first eviction; the pool bounds warm sessions, not concurrency. */
const evictOverflow = async (state: DriverState): Promise<void> => {
  while (state.sessions.size >= state.maxSessions) {
    const oldest = [...state.sessions.entries()].sort(
      ([, a], [, b]) => a.lastUsed - b.lastUsed,
    )[0];
    if (!oldest) return;
    state.sessions.delete(oldest[0]);
    await closeQuietly(oldest[1]);
  }
};

const open = async (
  state: DriverState,
  name: string,
): Promise<BrowserSession> => {
  await evictStale(state);
  const existing = state.sessions.get(name);
  if (existing) return existing;

  await evictOverflow(state);
  const session =
    state.backend === "belt"
      ? openBelt(state, name)
      : await openCdp(state, name);
  state.sessions.set(name, session);
  logger.info(
    { session: name, backend: state.backend },
    "browser session opened",
  );
  return session;
};

const shutdown = async (state: DriverState): Promise<void> => {
  for (const [name, session] of state.sessions) {
    state.sessions.delete(name);
    await closeQuietly(session);
  }
  // A sidecar's Chromium outlives us and serves the next process: disconnect
  // rather than close it.
  const browser = await state.browser?.catch(() => undefined);
  await browser?.disconnect();
  state.browser = undefined;
};

export function createBrowserDriver(settings: Settings): BrowserDriver {
  const backend = resolveBrowserBackend(settings.browser);
  const state: DriverState = {
    config: settings.browser,
    backend,
    maxSessions: resolveMaxSessions(settings.browser, backend),
    denyPrivate: !settings.web.allowPrivateFetch,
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
    // program could walk the host's private network through the page. Redirects
    // and subresources are covered by belt's `--deny-private`, and by
    // `guardRequests` on the cdp backend.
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
