import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ResultAsync } from "@onrails/result";
import { tryAsync } from "@renkonos/core";
import type { BrowserContext, KeyInput, Page } from "puppeteer-core";
import { resolveLocator } from "./locator";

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
 */
export interface BrowserSessionOptions {
  name: string;
  navigationTimeoutMs: number;
  /** Directory that screenshots for this session are written under. */
  screenshotDir: string;
}

/** Subset of puppeteer's box we use; avoids importing its type for two fields. */
interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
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

const MAX_CONSOLE_LINES = 100;
const MAX_CONSOLE_LINE_CHARS = 300;
/** Default quiet period for `waitForHydration`, matching the skill's REPL. */
const DEFAULT_QUIET_MS = 500;
const WAIT_FOR_TIMEOUT_MS = 15_000;
/** Poll step for `waitForUrl`; puppeteer has no URL predicate to await. */
const URL_POLL_MS = 100;
/** See {@link isBlankPng}: a real rendered page never encodes this small. */
const BLANK_PNG_BYTES = 3_000;

/**
 * Page-side scripts are passed as source strings rather than closures: the
 * package would otherwise need the DOM lib in its `tsconfig`, and that lib
 * then leaks into every consumer that typechecks these files.
 */
const PAINTED_SOURCE = `new Promise((resolve) => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)));
})`;

const BODY_TEXT_SOURCE = `document.body?.innerText ?? ""`;

const domQuietSource = (quietMs: number): string => `new Promise((resolve) => {
  const finish = () => { observer.disconnect(); resolve(null); };
  let timer = setTimeout(finish, ${quietMs});
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(finish, ${quietMs});
  });
  observer.observe(document.documentElement, {
    subtree: true, childList: true, attributes: true, characterData: true,
  });
})`;

export class BrowserSession {
  readonly name: string;
  #context: BrowserContext;
  #page: Page;
  #console: ConsoleLine[] = [];
  #screenshotDir: string;
  #screenshotSeq = 0;
  #lastUsed = Date.now();

  constructor(
    context: BrowserContext,
    page: Page,
    options: BrowserSessionOptions,
  ) {
    this.#context = context;
    this.#page = page;
    this.name = options.name;
    this.#screenshotDir = options.screenshotDir;

    page.setDefaultNavigationTimeout(options.navigationTimeoutMs);
    page.setDefaultTimeout(options.navigationTimeoutMs);
    page.on("console", (message) => {
      this.#record(message.type(), message.text());
    });
    // A thrown-and-unhandled page error never reaches `console`, and it is
    // exactly the failure a UI check is looking for.
    // puppeteer-core 25 widened the `pageerror` payload to `unknown`.
    page.on("pageerror", (error) => {
      this.#record(
        "error",
        error instanceof Error ? error.message : String(error),
      );
    });
  }

  get lastUsed(): number {
    return this.#lastUsed;
  }

  #touch(): void {
    this.#lastUsed = Date.now();
  }

  #record(type: string, text: string): void {
    const line =
      text.length > MAX_CONSOLE_LINE_CHARS
        ? `${text.slice(0, MAX_CONSOLE_LINE_CHARS)} …`
        : text;
    const previous = this.#console.at(-1);
    if (previous && previous.type === type && previous.text === line) {
      previous.count += 1;
      return;
    }
    if (this.#console.length >= MAX_CONSOLE_LINES) return;
    this.#console.push({ type, text: line, count: 1 });
  }

  #run<T>(work: () => Promise<T>): ResultAsync<T, Error> {
    this.#touch();
    return tryAsync(work());
  }

  /**
   * Puppeteer locators auto-wait for the element to be visible and stable, and
   * re-query on each action — so a click straight after a route change does not
   * need its own explicit wait.
   */
  #locator(raw: string) {
    return this.#page
      .locator(resolveLocator(raw))
      .setTimeout(WAIT_FOR_TIMEOUT_MS);
  }

  nav(url: string): ResultAsync<string, Error> {
    return this.#run(async () => {
      await this.#page.goto(url, { waitUntil: "domcontentloaded" });
      return this.#page.url();
    });
  }

  reload(): ResultAsync<string, Error> {
    return this.#run(async () => {
      await this.#page.reload({ waitUntil: "domcontentloaded" });
      return this.#page.url();
    });
  }

  /**
   * Visible *and painted*: a real layout box plus two animation frames, so an
   * `ok` can't mean "matched unpainted SSR markup".
   */
  waitFor(locator: string): ResultAsync<true, Error> {
    return this.#run(async () => {
      const box = await this.#boundingBox(locator);
      if (!box || box.width === 0 || box.height === 0) {
        throw new Error(`locator ${locator} matched a 0×0 element`);
      }
      await this.#page.evaluate(PAINTED_SOURCE);
      return true as const;
    });
  }

  /**
   * Puppeteer's locator waits for the element to be visible *and stable* before
   * handing back a handle, so this doubles as the visibility wait.
   */
  async #boundingBox(locator: string): Promise<BoundingBox | null> {
    const handle = await this.#page
      .locator(resolveLocator(locator))
      .setTimeout(WAIT_FOR_TIMEOUT_MS)
      .waitHandle();
    return handle.boundingBox();
  }

  /**
   * The generic "the SPA has settled" signal: wait until the DOM stops
   * mutating for `quietMs`. Prefer it over a fixed sleep before the first
   * interaction — a route Vite is still compiling can take 10s+, and a guessed
   * pause is either too short or wasted.
   */
  waitForHydration(quietMs = DEFAULT_QUIET_MS): ResultAsync<true, Error> {
    return this.#run(async () => {
      await this.#page.evaluate(domQuietSource(quietMs));
      return true as const;
    });
  }

  /**
   * Puppeteer has no `waitForURL`, and `waitForNavigation` misses a
   * history.pushState route change — which is most of what a SPA does. Poll
   * instead: cheap, and it catches both.
   */
  waitForUrl(substring: string): ResultAsync<string, Error> {
    return this.#run(async () => {
      const deadline = Date.now() + WAIT_FOR_TIMEOUT_MS;
      while (Date.now() < deadline) {
        const current = this.#page.url();
        if (current.includes(substring)) return current;
        await new Promise((resolve) => setTimeout(resolve, URL_POLL_MS));
      }
      throw new Error(
        `url did not contain ${substring} within ${WAIT_FOR_TIMEOUT_MS}ms (last: ${this.#page.url()})`,
      );
    });
  }

  waitIdle(): ResultAsync<true, Error> {
    return this.#run(async () => {
      await this.#page.waitForNetworkIdle();
      return true as const;
    });
  }

  click(locator: string): ResultAsync<true, Error> {
    return this.#run(async () => {
      await this.#locator(locator).click();
      return true as const;
    });
  }

  hover(locator: string): ResultAsync<true, Error> {
    return this.#run(async () => {
      await this.#locator(locator).hover();
      return true as const;
    });
  }

  /**
   * Goes through the real input pipeline, so React's `onChange` fires —
   * unlike assigning `el.value` from `evaluate`, which React never sees.
   */
  fill(locator: string, value: string): ResultAsync<true, Error> {
    return this.#run(async () => {
      await this.#locator(locator).fill(value);
      return true as const;
    });
  }

  type(text: string): ResultAsync<true, Error> {
    return this.#run(async () => {
      await this.#page.keyboard.type(text);
      return true as const;
    });
  }

  press(key: string): ResultAsync<true, Error> {
    return this.#run(async () => {
      // Keys arrive from a generated program as free text; puppeteer types the
      // parameter as a closed union of key names, so an unknown one has to fail
      // at runtime (as a Result) rather than being rejected at compile time.
      await this.#page.keyboard.press(key as KeyInput);
      return true as const;
    });
  }

  /**
   * `evaluate`, not `eval`: the argument is a source string run in the page,
   * and its result must be JSON-serializable to cross back into the sandbox.
   */
  evaluate(source: string): ResultAsync<unknown, Error> {
    return this.#run(() => this.#page.evaluate(`(() => { ${source} })()`));
  }

  /**
   * Runs before every navigation — for `window.__FOO__` globals an app reads
   * once, synchronously, during its first render. Must be called before `nav`;
   * setting them afterwards is too late for exactly those apps.
   */
  addInitScript(source: string): ResultAsync<true, Error> {
    return this.#run(async () => {
      await this.#page.evaluateOnNewDocument(source);
      return true as const;
    });
  }

  setHeader(name: string, value: string): ResultAsync<true, Error> {
    return this.#run(async () => {
      await this.#page.setExtraHTTPHeaders({ [name]: value });
      return true as const;
    });
  }

  /**
   * Cannot set `HttpOnly` auth cookies — those only ever come from a real
   * login. The pair is read back, so one that doesn't stick is an error rather
   * than a silent no-op.
   */
  setCookie(
    name: string,
    value: string,
    url?: string,
  ): ResultAsync<true, Error> {
    return this.#run(async () => {
      const target = url ?? this.#page.url();
      await this.#page.setCookie({ name, value, url: target });
      const stored = await this.#page.cookies(target);
      if (!stored.some((cookie) => cookie.name === name)) {
        throw new Error(`cookie ${name} did not stick for ${target}`);
      }
      return true as const;
    });
  }

  url(): ResultAsync<string, Error> {
    return this.#run(async () => this.#page.url());
  }

  title(): ResultAsync<string, Error> {
    return this.#run(() => this.#page.title());
  }

  /** The live DOM after scripts have run — not the server's original bytes. */
  html(): ResultAsync<string, Error> {
    return this.#run(() => this.#page.content());
  }

  text(locator?: string): ResultAsync<string, Error> {
    return this.#run(async () =>
      locator
        ? ((await this.#locator(locator)
            .map(
              (element) =>
                // biome-ignore lint/performance/useDomNodeTextContent: rendered text excludes hidden/script nodes
                (element as { innerText?: string }).innerText,
            )
            .wait()) ?? "")
        : ((await this.#page.evaluate(BODY_TEXT_SOURCE)) as string),
    );
  }

  screenshot(
    name?: string,
    viewportOnly = false,
  ): ResultAsync<ScreenshotResult, Error> {
    return this.#run(async () => {
      this.#screenshotSeq += 1;
      const file = `${String(this.#screenshotSeq).padStart(2, "0")}-${name ?? "shot"}.png`;
      const path = join(this.#screenshotDir, file);
      await mkdir(this.#screenshotDir, { recursive: true });
      const buffer = Buffer.from(
        await this.#page.screenshot({ fullPage: !viewportOnly }),
      );
      await writeFile(path, buffer);
      return { path, bytes: buffer.byteLength, blank: isBlankPng(buffer) };
    });
  }

  screenshotElement(locator: string): ResultAsync<ScreenshotResult, Error> {
    return this.#run(async () => {
      const box = await this.#boundingBox(locator);
      if (!box || box.width === 0 || box.height === 0) {
        throw new Error(`locator ${locator} matched a 0×0 element`);
      }
      this.#screenshotSeq += 1;
      const path = join(
        this.#screenshotDir,
        `${String(this.#screenshotSeq).padStart(2, "0")}-element.png`,
      );
      await mkdir(this.#screenshotDir, { recursive: true });
      // Clip the page rather than screenshotting the element handle: an
      // element screenshot trips on native `<dialog>`, transformed and animated
      // elements, and the bbox is already known-good here.
      const buffer = Buffer.from(await this.#page.screenshot({ clip: box }));
      await writeFile(path, buffer);
      return { path, bytes: buffer.byteLength, blank: isBlankPng(buffer) };
    });
  }

  /** Buffered console output; `errorsOnly` is the check worth making by default. */
  console(errorsOnly = true): ConsoleLine[] {
    this.#touch();
    return errorsOnly
      ? this.#console.filter((line) => line.type === "error")
      : [...this.#console];
  }

  clearConsole(): void {
    this.#console = [];
  }

  close(): ResultAsync<true, Error> {
    return tryAsync(this.#context.close().then(() => true as const));
  }
}

/**
 * Blank-frame probe by compressed size. PNG encodes a uniform image to
 * almost nothing, so a full-page capture under a few KB is a pre-paint or
 * all-white frame — which is a failure to launch dressed up as evidence.
 * Deliberately a hint (`blank: true`) rather than an error: a genuinely empty
 * page is a legal thing to screenshot.
 */
const isBlankPng = (buffer: Buffer): boolean =>
  buffer.byteLength < BLANK_PNG_BYTES;
