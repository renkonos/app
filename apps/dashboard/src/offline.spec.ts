import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("Offline shell assets", () => {
  const publicDir = join(import.meta.dir, "../public");
  const offlineHtmlPath = join(publicDir, "offline.html");
  const swJsPath = join(publicDir, "sw.js");

  it("offline.html renders the logo mark via /favicon.svg which features the new Renkon lotus root mark", () => {
    const content = readFileSync(offlineHtmlPath, "utf-8");
    expect(content).toContain('<img class="mark" src="/favicon.svg"');

    const faviconContent = readFileSync(
      join(publicDir, "favicon.svg"),
      "utf-8",
    );
    expect(faviconContent).not.toContain(">R</text>");
    expect(faviconContent).toContain('id="sumi-ink"');
    expect(faviconContent).toContain("feTurbulence");
    expect(faviconContent).toContain("feDisplacementMap");
    expect(faviconContent).toContain('<circle cx="50" cy="50" r="44"');
    expect(faviconContent).toContain('<circle cx="50" cy="50" r="11.4"');
  });

  it("sw.js pre-caches offline assets and handles offline fallback for cached assets", () => {
    const swContent = readFileSync(swJsPath, "utf-8");

    expect(swContent).toContain('const OFFLINE_URL = "/offline.html";');
    expect(swContent).toContain(
      'const OFFLINE_ASSETS = ["/offline.html", "/favicon.svg"];',
    );
    expect(swContent).toContain("cache.addAll(OFFLINE_ASSETS)");
    expect(swContent).toContain("OFFLINE_ASSETS.includes(url.pathname)");
  });
});
