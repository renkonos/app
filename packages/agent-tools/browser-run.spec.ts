import { describe, expect, it } from "bun:test";
import { errAsync, isErr, isOk, okAsync } from "@onrails/result";
import type { BrowserDriver, BrowserSession } from "@renkonos/browser";
import { executeBrowserRun } from "./browser-run";
import type { AgentToolServices, ToolCtx } from "./types";

const ctx: ToolCtx = { workspaceId: "00000000-0000-4000-8000-000000000099" };

type Call = { command: string; args: unknown[] };

/**
 * Fake driver behind a real QuickJS run: these tests are about the guest SDK
 * wiring — that `browser.fill(a, b)` reaches the session with both arguments,
 * that a failed command throws inside the program — not about Chromium.
 */
const fakeDriver = (calls: Call[], navigable = true) => {
  const record =
    (command: string) =>
    (...args: unknown[]) => {
      calls.push({ command, args });
      return okAsync(true);
    };

  const session = {
    nav: record("nav"),
    waitFor: record("waitFor"),
    waitForHydration: record("waitForHydration"),
    click: record("click"),
    fill: record("fill"),
    title: (...args: unknown[]) => {
      calls.push({ command: "title", args });
      return okAsync("Dashboard");
    },
    text: (...args: unknown[]) => {
      calls.push({ command: "text", args });
      return okAsync("Signed in as ada");
    },
    console: (errorsOnly?: boolean) => {
      calls.push({ command: "console", args: [errorsOnly] });
      return okAsync([{ type: "error", text: "GET /api 500", count: 2 }]);
    },
  } as unknown as BrowserSession;

  return {
    screenshotRoot: "/tmp/renkonos-browser-test",
    session: () => okAsync(session),
    assertNavigable: (url: string) =>
      navigable
        ? okAsync(new URL(url))
        : errAsync(new Error(`Disallowed private address: ${url}`)),
    close: () => okAsync(true as const),
    shutdown: async () => undefined,
  } as unknown as BrowserDriver;
};

const servicesWith = (browser?: BrowserDriver): AgentToolServices =>
  ({ browser }) as unknown as AgentToolServices;

const run = (code: string, services: AgentToolServices) =>
  executeBrowserRun(
    { code, session: "test", timeoutMs: 10_000 },
    services,
    ctx,
  );

describe("browser_run", () => {
  it("drives a session and returns the program's value", async () => {
    const calls: Call[] = [];
    const result = await run(
      `browser.nav("https://app.test/login");
       browser.waitForHydration();
       browser.fill('input[name="email"]', "ada@example.test");
       browser.click("role=button:Sign in");
       return { title: browser.title(), text: browser.text("sel=main") };`,
      servicesWith(fakeDriver(calls)),
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.result).toEqual({
      title: "Dashboard",
      text: "Signed in as ada",
    });
    expect(calls.map((call) => call.command)).toEqual([
      "nav",
      "waitForHydration",
      "fill",
      "click",
      "title",
      "text",
    ]);
    expect(calls[2]?.args).toEqual(['input[name="email"]', "ada@example.test"]);
  });

  it("returns buffered console errors to the program", async () => {
    const calls: Call[] = [];
    const result = await run(
      `browser.nav("https://app.test/"); return browser.console();`,
      servicesWith(fakeDriver(calls)),
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.result).toEqual([
      { type: "error", text: "GET /api 500", count: 2 },
    ]);
  });

  it("blocks navigation the SSRF guard rejects, as a catchable guest error", async () => {
    const result = await run(
      `try { browser.nav("http://169.254.169.254/"); return "navigated"; }
       catch (error) { return String(error.message); }`,
      servicesWith(fakeDriver([], false)),
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(String(result.value.result)).toContain("Disallowed private address");
  });

  it("reports an unavailable browser rather than launching one", async () => {
    const result = await run(
      `return browser.nav("https://app.test/");`,
      servicesWith(undefined),
    );

    expect(isErr(result)).toBe(true);
    if (!isErr(result)) return;
    expect(result.error.message).toContain("not available");
  });

  it("exposes search.web when a provider is configured", async () => {
    const services = {
      ...servicesWith(fakeDriver([])),
      webSearch: {
        name: "brave" as const,
        search: () =>
          okAsync({
            provider: "brave" as const,
            query: "bun",
            hits: [{ title: "Bun", url: "https://bun.sh", snippet: "runtime" }],
          }),
      },
    } as unknown as AgentToolServices;

    const result = await run(
      `return search.web({ query: "bun", limit: 1 }).map(hit => hit.url);`,
      services,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.result).toEqual(["https://bun.sh"]);
  });

  it("serializes concurrent programs on its lane without dropping either", async () => {
    const [first, second] = await Promise.all([
      run("return 1;", servicesWith(fakeDriver([]))),
      run("return 2;", servicesWith(fakeDriver([]))),
    ]);

    expect(isOk(first) && first.value.result).toBe(1);
    expect(isOk(second) && second.value.result).toBe(2);
  });
});
