import type { ResultAsync } from "@onrails/result";

/**
 * One browser tab plus the state a sandbox program accumulates against it:
 * console output, screenshots taken, extra request headers. Commands mirror
 * the `chrome-driver` skill one-for-one so a batch written there transfers
 * unchanged — the difference is that here they're methods a generated program
 * composes, rather than lines piped to a REPL.
 *
 * Every command returns a `ResultAsync`: a failed click on page three of a
 * program must come back as a value the program (and then the model) can see,
 * not an exception that discards the work already done.
 *
 * An interface so the driver can back it with more than one engine
 * (puppeteer over CDP today; belt webdriver next, see issue #438).
 */
export interface BrowserSession {
  readonly name: string;
  /** Epoch ms of the last command; drives idle and overflow eviction. */
  readonly lastUsed: number;
  /** True once the underlying page or process is gone; the driver drops it. */
  readonly exited: boolean;

  nav(url: string): ResultAsync<string, Error>;
  reload(): ResultAsync<string, Error>;
  /** Visible *and painted*, so an `ok` can't mean unpainted SSR markup. */
  waitFor(locator: string): ResultAsync<true, Error>;
  /** Wait until the DOM stops mutating for `quietMs`. */
  waitForHydration(quietMs?: number): ResultAsync<true, Error>;
  /** Resolves with the URL once it contains `substring`. */
  waitForUrl(substring: string): ResultAsync<string, Error>;
  waitIdle(): ResultAsync<true, Error>;

  click(locator: string): ResultAsync<true, Error>;
  hover(locator: string): ResultAsync<true, Error>;
  /** Through the real input pipeline, so React's `onChange` fires. */
  fill(locator: string, value: string): ResultAsync<true, Error>;
  /** Types into whatever element has focus. */
  type(text: string): ResultAsync<true, Error>;
  press(key: string): ResultAsync<true, Error>;

  /** Runs `source` as a function body in the page; result must be JSON. */
  evaluate(source: string): ResultAsync<unknown, Error>;
  /** Runs before every later navigation; call before `nav`. */
  addInitScript(source: string): ResultAsync<true, Error>;
  setHeader(name: string, value: string): ResultAsync<true, Error>;
  /** A cookie that can't be set is an error, not a silent no-op. */
  setCookie(
    name: string,
    value: string,
    url?: string,
  ): ResultAsync<true, Error>;

  url(): ResultAsync<string, Error>;
  title(): ResultAsync<string, Error>;
  /** The live DOM after scripts have run — not the server's original bytes. */
  html(): ResultAsync<string, Error>;
  text(locator?: string): ResultAsync<string, Error>;

  screenshot(
    name?: string,
    viewportOnly?: boolean,
  ): ResultAsync<ScreenshotResult, Error>;
  screenshotElement(locator: string): ResultAsync<ScreenshotResult, Error>;

  /** Buffered console output; `errorsOnly` is the check worth making by default. */
  console(errorsOnly?: boolean): ResultAsync<ConsoleLine[], Error>;
  clearConsole(): ResultAsync<true, Error>;
  close(): ResultAsync<true, Error>;
}

export interface BrowserSessionOptions {
  name: string;
  navigationTimeoutMs: number;
  /** Directory that screenshots for this session are written under. */
  screenshotDir: string;
}

/** Where a screenshot landed, so the caller can Read the actual frame. */
export interface ScreenshotResult {
  path: string;
  bytes: number;
  /**
   * True when the frame is near-uniform — what a pre-paint capture looks
   * like. Reported rather than thrown: an intentionally blank page is legal.
   */
  blank: boolean;
}

/** One console message, already truncated to a single readable line. */
export interface ConsoleLine {
  type: string;
  text: string;
  /** Consecutive repeats are collapsed rather than re-listed. */
  count: number;
}
