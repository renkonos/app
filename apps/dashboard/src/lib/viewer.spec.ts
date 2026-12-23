import { describe, expect, it } from "bun:test";
import { parseViewerCookie } from "./viewer";

describe("parseViewerCookie", () => {
  it.each([
    ["de-DE|Pacific/Auckland", "de-DE", "Pacific/Auckland"],
    [undefined, "en-US", "UTC"],
    ["de-DE|Nowhere/City", "en-US", "UTC"],
    ["not a locale|UTC", "en-US", "UTC"],
    ["", "en-US", "UTC"],
  ])("reads %p as %s in %s", (raw, locale, timeZone) => {
    expect(parseViewerCookie(raw)).toMatchObject({ locale, timeZone });
  });
});
