import { errAsync, okAsync, type ResultAsync } from "@onrails/result";
import type { BrowserSession } from "@renkonos/browser";
import { distillHtmlIsolated } from "@renkonos/web";
import { z } from "zod";
import type { HostCall, SandboxExtension } from "./memory-query-sandbox";
import type { AgentToolServices, ToolCtx } from "./types";

/**
 * The `browser.*` / `search.*` SDK a `browser_run` program sees. Command names
 * and locator syntax follow the `chrome-driver` skill exactly, so a batch
 * written against that skill ports over by turning each line into a call.
 *
 * Everything is synchronous from the guest's point of view — asyncified host
 * functions look blocking inside QuickJS — which is what makes a browser
 * script readable: `browser.nav(url); browser.waitFor("text=Ready");`.
 */
const BROWSER_SDK_PRELUDE = `
globalThis.browser = {
  nav: (url) => __call("browser_nav", { url }),
  reload: () => __call("browser_reload", {}),
  waitFor: (locator) => __call("browser_wait_for", { locator }),
  waitForHydration: (quietMs) => __call("browser_wait_for_hydration", { quietMs }),
  waitForUrl: (substring) => __call("browser_wait_for_url", { substring }),
  waitIdle: () => __call("browser_wait_idle", {}),
  click: (locator) => __call("browser_click", { locator }),
  hover: (locator) => __call("browser_hover", { locator }),
  fill: (locator, value) => __call("browser_fill", { locator, value }),
  type: (text) => __call("browser_type", { text }),
  press: (key) => __call("browser_press", { key }),
  eval: (js) => __call("browser_eval", { js }),
  text: (locator) => __call("browser_text", { locator }),
  html: () => __call("browser_html", {}),
  markdown: () => __call("browser_markdown", {}),
  screenshot: (name, viewportOnly) => __call("browser_screenshot", { name, viewportOnly }),
  screenshotElement: (locator) => __call("browser_screenshot_element", { locator }),
  url: () => __call("browser_url", {}),
  title: () => __call("browser_title", {}),
  console: (errorsOnly) => __call("browser_console", { errorsOnly }),
  setCookie: (name, value, url) => __call("browser_set_cookie", { name, value, url }),
  setHeader: (name, value) => __call("browser_set_header", { name, value }),
  addInitScript: (js) => __call("browser_add_init_script", { js }),
};
globalThis.search = {
  web: (opts) => __call("search_web", typeof opts === "string" ? { query: opts } : opts),
};
`;

/** Live DOM of a heavy page; capped before it can crowd out the result. */
const MAX_HTML_CHARS = 500_000;
const MAX_TEXT_CHARS = 200_000;

const locatorArg = z.object({ locator: z.string().min(1) });

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max)}\n… [truncated]` : value;

export interface BrowserSandboxOptions {
  /**
   * Which browser session the program drives. Reusing a name across calls
   * keeps cookies and the current page — the only way a login survives from
   * one program to the next.
   */
  sessionName: string;
}

/**
 * Builds the extension. The session is resolved per host call rather than once
 * up front, so a program that never touches `browser.*` (search only) doesn't
 * launch Chromium at all.
 */
export const createBrowserSandboxExtension = (
  options: BrowserSandboxOptions,
): SandboxExtension => ({
  prelude: BROWSER_SDK_PRELUDE,
  hostCalls: ({ services, ctx, budgeted }) => {
    const call: SessionCall = (schema, run) =>
      budgeted((argsJson: string) =>
        envelope(
          withSession(services, options.sessionName, (session) =>
            run(schema.parse(JSON.parse(argsJson)), session),
          ),
        ),
      );

    return {
      // Navigation is the one command that leaves RenkonOS's own reach, so the
      // SSRF guard sits here rather than on the driver's session handle.
      browser_nav: budgeted((argsJson: string) =>
        envelope(navigate(services, options.sessionName, argsJson)),
      ),
      ...navigationCalls(call),
      ...interactionCalls(call),
      ...readCalls(call),
      ...stateCalls(call),
      search_web: budgeted((argsJson: string) =>
        envelope(searchWeb(services, ctx, argsJson)),
      ),
    };
  },
});

/**
 * Binds one guest command to a session method: parse the arguments, resolve
 * the session, run, and hand back the envelope the prelude unwraps.
 */
type SessionCall = <TInput, TOutput>(
  schema: z.ZodType<TInput>,
  run: (input: TInput, session: BrowserSession) => ResultAsync<TOutput, Error>,
) => HostCall;

const navigationCalls = (call: SessionCall): Record<string, HostCall> => ({
  browser_reload: call(z.object({}), (_input, session) => session.reload()),
  browser_wait_for: call(locatorArg, (input, session) =>
    session.waitFor(input.locator),
  ),
  browser_wait_for_hydration: call(
    z.object({ quietMs: z.number().int().positive().optional() }),
    (input, session) => session.waitForHydration(input.quietMs),
  ),
  browser_wait_for_url: call(
    z.object({ substring: z.string().min(1) }),
    (input, session) => session.waitForUrl(input.substring),
  ),
  browser_wait_idle: call(z.object({}), (_input, session) =>
    session.waitIdle(),
  ),
});

const interactionCalls = (call: SessionCall): Record<string, HostCall> => ({
  browser_click: call(locatorArg, (input, session) =>
    session.click(input.locator),
  ),
  browser_hover: call(locatorArg, (input, session) =>
    session.hover(input.locator),
  ),
  browser_fill: call(
    z.object({ locator: z.string().min(1), value: z.string() }),
    (input, session) => session.fill(input.locator, input.value),
  ),
  browser_type: call(z.object({ text: z.string() }), (input, session) =>
    session.type(input.text),
  ),
  browser_press: call(z.object({ key: z.string().min(1) }), (input, session) =>
    session.press(input.key),
  ),
});

const readCalls = (call: SessionCall): Record<string, HostCall> => ({
  browser_eval: call(z.object({ js: z.string().min(1) }), (input, session) =>
    session.evaluate(input.js),
  ),
  browser_text: call(
    z.object({ locator: z.string().min(1).optional() }),
    (input, session) =>
      session.text(input.locator).map((text) => truncate(text, MAX_TEXT_CHARS)),
  ),
  browser_html: call(z.object({}), (_input, session) =>
    session.html().map((html) => truncate(html, MAX_HTML_CHARS)),
  ),
  // The distilled read of the *rendered* page — the reason to drive a browser
  // at all for a JS-heavy site that a plain fetch returns empty.
  browser_markdown: call(z.object({}), (_input, session) =>
    session
      .url()
      .andThen((url) => session.html().map((html) => ({ url, html })))
      .andThen(({ url, html }) =>
        distillHtmlIsolated(html, url).mapErr((error: Error) => error),
      )
      .map((page) => ({
        url: page.url,
        title: page.title,
        content: truncate(page.content, MAX_TEXT_CHARS),
      })),
  ),
  browser_screenshot: call(
    z.object({
      name: z.string().min(1).optional(),
      viewportOnly: z.boolean().optional(),
    }),
    (input, session) => session.screenshot(input.name, input.viewportOnly),
  ),
  browser_screenshot_element: call(locatorArg, (input, session) =>
    session.screenshotElement(input.locator),
  ),
  browser_url: call(z.object({}), (_input, session) => session.url()),
  browser_title: call(z.object({}), (_input, session) => session.title()),
  browser_console: call(
    z.object({ errorsOnly: z.boolean().optional() }),
    (input, session) => okOf(session.console(input.errorsOnly ?? true)),
  ),
});

const stateCalls = (call: SessionCall): Record<string, HostCall> => ({
  browser_set_cookie: call(
    z.object({
      name: z.string().min(1),
      value: z.string(),
      url: z.string().url().optional(),
    }),
    (input, session) => session.setCookie(input.name, input.value, input.url),
  ),
  browser_set_header: call(
    z.object({ name: z.string().min(1), value: z.string() }),
    (input, session) => session.setHeader(input.name, input.value),
  ),
  browser_add_init_script: call(
    z.object({ js: z.string().min(1) }),
    (input, session) => session.addInitScript(input.js),
  ),
});

const searchInput = z.object({
  query: z.string().min(1),
  limit: z.number().int().positive().max(20).optional(),
  site: z.string().min(1).optional(),
  freshness: z
    .union([
      z.literal("day"),
      z.literal("week"),
      z.literal("month"),
      z.literal("year"),
    ])
    .optional(),
});

const searchWeb = (
  services: AgentToolServices,
  ctx: ToolCtx,
  argsJson: string,
): ResultAsync<unknown, Error> => {
  if (!services.webSearch) {
    return errAsync(
      new Error(
        "web search is not configured on this instance — browse a known URL " +
          "with browser.nav instead",
      ),
    );
  }
  const input = searchInput.parse(JSON.parse(argsJson));
  return services.webSearch
    .search({ ...input, ...(ctx.signal ? { signal: ctx.signal } : {}) })
    .map((response) => response.hits);
};

const navigate = (
  services: AgentToolServices,
  sessionName: string,
  argsJson: string,
): ResultAsync<string, Error> => {
  const input = z
    .object({ url: z.string().min(1) })
    .parse(JSON.parse(argsJson));
  const driver = services.browser;
  return !driver
    ? errAsync(browserUnavailable())
    : driver
        .assertNavigable(input.url)
        .andThen((url) =>
          driver
            .session(sessionName)
            .andThen((session) => session.nav(url.href)),
        );
};

const withSession = <T>(
  services: AgentToolServices,
  sessionName: string,
  run: (session: BrowserSession) => ResultAsync<T, Error>,
): ResultAsync<T, Error> =>
  services.browser
    ? services.browser.session(sessionName).andThen(run)
    : errAsync(browserUnavailable());

const browserUnavailable = (): Error =>
  new Error(
    "browser driving is not available on this instance (no Chromium " +
      "configured) — use web_search or web_fetch instead",
  );

/**
 * Same `{ ok, value } | { ok, error }` envelope the retrieval SDK uses: a
 * failed command must reach the program as a throwable error, not as a
 * rejected host promise QuickJS would surface opaquely.
 */
const envelope = (result: ResultAsync<unknown, Error>): Promise<string> =>
  result.match(
    (value) => JSON.stringify({ ok: true, value: value ?? null }),
    (error) => JSON.stringify({ ok: false, error: error.message }),
  );

/** Lifts a synchronous read (buffered console output) into the same chain. */
const okOf = <T>(value: T): ResultAsync<T, Error> => okAsync(value);
