import type { ResultAsync } from "@onrails/result";
import { tryAsync } from "@renkonos/core";
import type { HTTPRequest, Page } from "puppeteer-core";

type UrlCheck = (url: string) => ResultAsync<URL, Error>;

/** These never leave the browser, so there is no address to check. */
const LOCAL_SCHEMES = new Set(["data:", "blob:", "about:"]);

const staysInBrowser = (url: string): boolean =>
  LOCAL_SCHEMES.has(URL.parse(url)?.protocol ?? "");

const settle = async (request: HTTPRequest, check: UrlCheck): Promise<void> => {
  const url = request.url();
  const isAllowed =
    staysInBrowser(url) ||
    (await check(url).match(
      () => true,
      () => false,
    ));
  // Rejects when the page went away while the check ran; nothing to settle.
  await tryAsync(
    isAllowed ? request.continue() : request.abort("accessdenied"),
  );
};

/**
 * Applies the SSRF check to every request a page makes, as belt's
 * `--deny-private` does. Checking the navigation target alone is not enough:
 * the page can redirect to a private address, or load one as a subresource.
 *
 * shortcut: WebSockets, popups and DNS rebinding still get through, because
 * CDP does not intercept the first, a popup is its own page, and Chromium
 * resolves names itself. Block private ranges at the network of the browser
 * container if that matters.
 */
export const guardRequests = async (
  page: Page,
  check: UrlCheck,
): Promise<void> => {
  page.on("request", (request) => {
    void settle(request, check);
  });
  await page.setRequestInterception(true);
};
