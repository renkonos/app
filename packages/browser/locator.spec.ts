import { describe, expect, test } from "bun:test";
import { parseLocator, resolveLocator } from "./locator";

describe("parseLocator", () => {
  test("text= is a substring match, kept verbatim after the prefix", () => {
    expect(parseLocator("text=Save changes")).toEqual({
      kind: "text",
      text: "Save changes",
    });
  });

  test("role= splits on the first colon only, so names may contain colons", () => {
    expect(parseLocator("role=button:Delete: forever")).toEqual({
      kind: "role",
      role: "button",
      name: "Delete: forever",
    });
  });

  test("role= without a name matches on role alone", () => {
    expect(parseLocator("role=dialog")).toEqual({
      kind: "role",
      role: "dialog",
    });
  });

  test("sel= strips the prefix", () => {
    expect(parseLocator("sel=dialog[open] .row")).toEqual({
      kind: "css",
      selector: "dialog[open] .row",
    });
  });

  test("a bare string is CSS, including puppeteer pseudo-classes", () => {
    expect(parseLocator("button::-p-text(New item)")).toEqual({
      kind: "css",
      selector: "button::-p-text(New item)",
    });
  });

  test("a CSS selector containing text= is not mistaken for a text locator", () => {
    expect(parseLocator("sel=[data-q=text=x]")).toEqual({
      kind: "css",
      selector: "[data-q=text=x]",
    });
  });
});

/**
 * The compiled form is what puppeteer actually receives, so the `text=`/`role=`
 * vocabulary from the `chrome-driver` skill is only preserved if these hold.
 */
describe("resolveLocator", () => {
  test("text= compiles to the puppeteer text pseudo-selector", () => {
    expect(resolveLocator("text=Save changes")).toBe("::-p-text(Save changes)");
  });

  test("role= with a name compiles to an aria selector carrying both", () => {
    expect(resolveLocator("role=button:Save")).toBe(
      '::-p-aria([name="Save"][role="button"])',
    );
  });

  test("role= alone matches on role", () => {
    expect(resolveLocator("role=dialog")).toBe('::-p-aria([role="dialog"])');
  });

  test("css passes through untouched, so page-specific selectors still work", () => {
    expect(resolveLocator("sel=dialog[open] .row")).toBe("dialog[open] .row");
    expect(resolveLocator(".a > .b")).toBe(".a > .b");
  });

  test("a closing paren in the text is escaped, not left to end the selector", () => {
    expect(resolveLocator("text=Delete (forever)")).toBe(
      "::-p-text(Delete (forever\\))",
    );
  });

  test("a backslash in the text is escaped before the paren pass", () => {
    expect(resolveLocator("text=a\\b")).toBe("::-p-text(a\\\\b)");
  });
});
