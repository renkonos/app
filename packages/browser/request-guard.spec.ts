import { describe, expect, test } from "bun:test";
import { assertSafeUrl } from "@renkonos/web";
import type { HTTPRequest, Page } from "puppeteer-core";
import { guardRequests } from "./request-guard";

type RequestHandler = (request: HTTPRequest) => void;

/** Resolves with what the guard decided for a request to `url`. */
const decisionFor = async (url: string): Promise<string> => {
  let onRequest: RequestHandler | undefined;
  let isIntercepting = false;
  await guardRequests(
    {
      on: (_event: string, handler: RequestHandler) => {
        onRequest = handler;
      },
      setRequestInterception: async (enabled: boolean) => {
        isIntercepting = enabled;
      },
    } as unknown as Page,
    (target) =>
      assertSafeUrl(target, {
        lookup: async (host) => [
          {
            address: host === "rebound.test" ? "10.0.0.5" : "93.184.216.34",
            family: 4,
          },
        ],
      }).mapErr((error): Error => error),
  );
  expect(isIntercepting).toBe(true);
  return new Promise((resolve) => {
    onRequest?.({
      url: () => url,
      continue: async () => resolve("continue"),
      abort: async (reason: string) => resolve(reason),
    } as unknown as HTTPRequest);
  });
};

describe("guardRequests", () => {
  test.each([
    ["https://example.test/app.js", "continue"],
    ["data:text/plain,hi", "continue"],
    ["about:blank", "continue"],
    ["http://169.254.169.254/latest/meta-data", "accessdenied"],
    ["http://rebound.test/", "accessdenied"],
    ["http://[::1]:5432/", "accessdenied"],
    ["file:///etc/passwd", "accessdenied"],
  ])("%s -> %s", async (url, decision) => {
    expect(await decisionFor(url)).toBe(decision);
  });
});
