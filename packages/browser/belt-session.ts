import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { err, ok, type Result, type ResultAsync } from "@onrails/result";
import { tryAsync } from "@renkonos/core";
import { BeltClient, type BeltReply } from "./belt-client";
import { errorsOnly, recordConsoleLine } from "./console-lines";
import type {
  BrowserSession,
  BrowserSessionOptions,
  ConsoleLine,
  ScreenshotResult,
} from "./session";

export interface BeltSessionOptions extends BrowserSessionOptions {
  /** belt executable, plus any leading arguments (a test passes a fake). */
  command: readonly string[];
  /** Browser binary for `--browser`; belt finds one itself when unset. */
  browserPath?: string;
  /** Show the browser window (`--headed`), for debugging. */
  headed?: boolean;
  /** Pass `--deny-private`, which also checks redirects and subresources. */
  denyPrivate: boolean;
  /** belt's own exit if no command arrives: the backstop for a dead parent. */
  idleTimeoutMs?: number;
}

/** Default quiet period for `waitForHydration`, matching the puppeteer one. */
const DEFAULT_QUIET_MS = 500;
/** Headroom over belt's own step timeout before the client gives up on it. */
const REPLY_GRACE_MS = 10_000;

const BELT_CONSOLE_TYPES: Readonly<Record<string, string>> = {
  warning: "warn",
  exception: "error",
};

/** belt prints console entries as `type: text`; map to puppeteer's names. */
const parseConsoleEntry = (entry: string): [string, string] => {
  const separator = entry.indexOf(": ");
  const raw = separator === -1 ? "log" : entry.slice(0, separator);
  const text = separator === -1 ? entry : entry.slice(separator + 2);
  return [BELT_CONSOLE_TYPES[raw] ?? raw, text.replace(/\s+/g, " ").trim()];
};

const toValue = (reply: BeltReply): Result<unknown, Error> =>
  reply.ok ? ok(reply.value) : err(new Error(reply.error));

const asString = (value: unknown): string =>
  typeof value === "string" ? value : "";

/**
 * Bytes from belt's `{ bytes, path }` value; `blank` from its near-blank
 * warning, which uses the same small-PNG heuristic the puppeteer side does.
 */
const toScreenshot = (path: string, reply: BeltReply): ScreenshotResult => {
  const value = reply.ok ? (reply.value as { bytes?: number }) : undefined;
  return {
    path,
    bytes: typeof value?.bytes === "number" ? value.bytes : 0,
    blank: reply.ok && (reply.warn?.includes("near-blank") ?? false),
  };
};

/**
 * {@link BrowserSession} over one `belt webdriver --repl` process, which owns
 * one headless Chromium. Nothing runs until the session is opened, and the
 * browser goes when the session closes.
 */
export class BeltSession implements BrowserSession {
  readonly name: string;
  #client: BeltClient;
  #screenshotDir: string;
  #screenshotSeq = 0;
  #initScriptSeq = 0;
  #initScriptDir?: Promise<string>;
  #lastUsed = Date.now();

  private constructor(client: BeltClient, options: BeltSessionOptions) {
    this.#client = client;
    this.name = options.name;
    this.#screenshotDir = options.screenshotDir;
  }

  /** Spawns belt; a missing executable comes back as an error, not a throw. */
  static start(options: BeltSessionOptions): Result<BeltSession, Error> {
    const flags = [
      "--timeout",
      `${options.navigationTimeoutMs}ms`,
      ...(options.browserPath ? ["--browser", options.browserPath] : []),
      ...(options.headed ? ["--headed"] : []),
      ...(options.denyPrivate ? ["--deny-private"] : []),
      ...(options.idleTimeoutMs
        ? ["--idle-timeout", `${options.idleTimeoutMs}ms`]
        : []),
    ];
    try {
      const client = new BeltClient({
        command: [...options.command, ...flags],
        replyTimeoutMs: options.navigationTimeoutMs + REPLY_GRACE_MS,
      });
      return ok(new BeltSession(client, options));
    } catch (error) {
      return err(
        new Error(`could not start belt: ${(error as Error).message}`),
      );
    }
  }

  get lastUsed(): number {
    return this.#lastUsed;
  }

  /** True once belt has exited; the driver drops such a session. */
  get exited(): boolean {
    return this.#client.exited;
  }

  #send(verb: string, ...args: string[]): ResultAsync<BeltReply, Error> {
    this.#lastUsed = Date.now();
    return this.#client.send(verb, ...args);
  }

  #value(verb: string, ...args: string[]): ResultAsync<unknown, Error> {
    return this.#send(verb, ...args).andThen(toValue);
  }

  #string(verb: string, ...args: string[]): ResultAsync<string, Error> {
    return this.#value(verb, ...args).map(asString);
  }

  #done(verb: string, ...args: string[]): ResultAsync<true, Error> {
    return this.#value(verb, ...args).map(() => true as const);
  }

  nav(url: string): ResultAsync<string, Error> {
    return this.#string("goto", url);
  }

  reload(): ResultAsync<string, Error> {
    return this.#string("reload");
  }

  waitFor(locator: string): ResultAsync<true, Error> {
    return this.#done("wait-for", locator);
  }

  waitForHydration(quietMs = DEFAULT_QUIET_MS): ResultAsync<true, Error> {
    // A bare number is seconds to belt, so the unit is always explicit.
    return this.#done("wait-for-hydration", `${quietMs}ms`);
  }

  waitForUrl(substring: string): ResultAsync<string, Error> {
    return this.#string("wait-for-url", substring);
  }

  waitIdle(): ResultAsync<true, Error> {
    return this.#done("wait-for-network-idle");
  }

  click(locator: string): ResultAsync<true, Error> {
    return this.#done("click", locator);
  }

  hover(locator: string): ResultAsync<true, Error> {
    return this.#done("hover", locator);
  }

  fill(locator: string, value: string): ResultAsync<true, Error> {
    return this.#done("fill", locator, value);
  }

  /** With no locator, belt types into the focused element. */
  type(text: string): ResultAsync<true, Error> {
    return this.#done("type", text);
  }

  press(key: string): ResultAsync<true, Error> {
    return this.#done("press", key);
  }

  evaluate(source: string): ResultAsync<unknown, Error> {
    return this.#value("eval", `(() => { ${source} })()`);
  }

  /** belt reads init scripts from a file, so the source goes to a temp one. */
  addInitScript(source: string): ResultAsync<true, Error> {
    this.#initScriptSeq += 1;
    const seq = this.#initScriptSeq;
    return tryAsync(this.#writeInitScript(seq, source)).andThen((path) =>
      this.#done("init-script", path),
    );
  }

  async #writeInitScript(seq: number, source: string): Promise<string> {
    this.#initScriptDir ??= mkdtemp(join(tmpdir(), "renkonos-belt-"));
    const path = join(await this.#initScriptDir, `${seq}.js`);
    await Bun.write(path, source);
    return path;
  }

  setHeader(name: string, value: string): ResultAsync<true, Error> {
    return this.#done("header", "set", name, value);
  }

  setCookie(
    name: string,
    value: string,
    url?: string,
  ): ResultAsync<true, Error> {
    return url === undefined
      ? this.#done("cookie", "set", name, value)
      : this.#done("cookie", "set", name, value, url);
  }

  url(): ResultAsync<string, Error> {
    return this.#string("url");
  }

  title(): ResultAsync<string, Error> {
    return this.#string("title");
  }

  html(): ResultAsync<string, Error> {
    return this.#string("html");
  }

  /** `text <loc>` waits up to `--timeout` for the element, as actions do. */
  text(locator?: string): ResultAsync<string, Error> {
    return locator === undefined
      ? this.#string("text")
      : this.#string("text", locator);
  }

  screenshot(
    name?: string,
    viewportOnly = false,
  ): ResultAsync<ScreenshotResult, Error> {
    const path = this.#nextShotPath(name ?? "shot");
    const flags = viewportOnly ? [] : ["--full-page"];
    return this.#shoot(path, flags);
  }

  screenshotElement(locator: string): ResultAsync<ScreenshotResult, Error> {
    return this.#shoot(this.#nextShotPath("element"), ["--selector", locator]);
  }

  #nextShotPath(name: string): string {
    this.#screenshotSeq += 1;
    const file = `${String(this.#screenshotSeq).padStart(2, "0")}-${name}.png`;
    return join(this.#screenshotDir, file);
  }

  #shoot(path: string, flags: string[]): ResultAsync<ScreenshotResult, Error> {
    return tryAsync(mkdir(this.#screenshotDir, { recursive: true }))
      .andThen(() => this.#send("screenshot", path, ...flags))
      .andThen((reply) =>
        reply.ok ? ok(toScreenshot(path, reply)) : err(new Error(reply.error)),
      );
  }

  /** `--full` lists every entry; collapsing and filtering stay on our side. */
  console(onlyErrors = true): ResultAsync<ConsoleLine[], Error> {
    return this.#value("console", "--full").map((value) => {
      const lines: ConsoleLine[] = [];
      for (const entry of Array.isArray(value) ? value : []) {
        const [type, text] = parseConsoleEntry(String(entry));
        recordConsoleLine(lines, type, text);
      }
      return onlyErrors ? errorsOnly(lines) : lines;
    });
  }

  clearConsole(): ResultAsync<true, Error> {
    return this.#done("console", "--clear");
  }

  close(): ResultAsync<true, Error> {
    const dir = this.#initScriptDir;
    return tryAsync(
      this.#client
        .close()
        .then(() =>
          dir?.then((path) => rm(path, { recursive: true, force: true })),
        )
        .then(() => true as const),
    );
  }
}
