import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { writeCookie } from "~/lib/cookies";

const VIEWER_COOKIE_NAME = "renkonos_viewer";
const VIEWER_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * Everything a formatted date depends on besides the date. Formatters take it
 * as an argument, because the defaults of the runtime differ between the
 * server and the browser, and a difference breaks hydration.
 */
export type Viewer = {
  readonly locale: string;
  readonly timeZone: string;
  readonly now: number;
};

export const browserViewer = (): Viewer => {
  const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
  return { locale, timeZone, now: Date.now() };
};

/** Reads `<locale>|<time zone>`. A value that `Intl` rejects gives the default. */
export function parseViewerCookie(raw: string | undefined): Viewer {
  const now = Date.now();
  const [locale = "en-US", timeZone = "UTC"] = raw?.split("|") ?? [];
  try {
    new Intl.DateTimeFormat(locale, { timeZone });
    return { locale, timeZone, now };
  } catch {
    return { locale: "en-US", timeZone: "UTC", now };
  }
}

/** Saves the locale and time zone of the browser for the next server render. */
export function persistViewer(): void {
  const { locale, timeZone } = browserViewer();
  writeCookie(
    VIEWER_COOKIE_NAME,
    `${locale}|${timeZone}`,
    VIEWER_COOKIE_MAX_AGE,
  );
}

/** The viewer of the current request during SSR, or of this browser. */
export const loadViewer = createIsomorphicFn()
  .server(() => parseViewerCookie(getCookie(VIEWER_COOKIE_NAME)))
  .client(browserViewer);
