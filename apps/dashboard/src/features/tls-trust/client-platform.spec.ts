import { describe, expect, it } from "bun:test";
import {
  buildInstallCommands,
  buildTrustUrls,
  detectClientPlatform,
  isIosNonSafari,
} from "./client-platform";

describe("client-platform", () => {
  it.each([
    {
      label: "iPhone Safari",
      ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      touch: 5,
      expected: "ios",
    },
    {
      label: "iPadOS desktop UA",
      ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
      touch: 5,
      expected: "ios",
    },
    {
      label: "macOS desktop",
      ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
      touch: 0,
      expected: "macos",
    },
    {
      label: "Android Chrome",
      ua: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
      touch: 5,
      expected: "android",
    },
    {
      label: "Windows Edge",
      ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0",
      touch: 0,
      expected: "windows",
    },
    {
      label: "Linux Firefox",
      ua: "Mozilla/5.0 (X11; Fedora; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0",
      touch: 0,
      expected: "linux",
    },
  ])("detects $label as $expected", ({ ua, touch, expected }) => {
    expect(detectClientPlatform(ua, touch)).toBe(expected);
  });

  it("identifies non-Safari browsers on iOS", () => {
    expect(
      isIosNonSafari("Mozilla/5.0 (iPhone) CriOS/130.0 Mobile Safari"),
    ).toBe(true);
    expect(
      isIosNonSafari("Mozilla/5.0 (iPhone) Version/18.0 Mobile Safari"),
    ).toBe(false);
  });

  it("builds plain-HTTP onboarding URLs and HTTPS target from origin", () => {
    const urls = buildTrustUrls("https://renkonos.local");
    expect(urls).toEqual({
      host: "renkonos.local",
      httpTrustUrl: "http://renkonos.local/trust",
      httpCrtUrl: "http://renkonos.local/api/tls/ca.crt",
      httpMobileconfigUrl: "http://renkonos.local/api/tls/ca.mobileconfig",
      httpsHomeUrl: "https://renkonos.local/",
    });
  });

  it("builds OS install commands pointing at the HTTP cert endpoint", () => {
    const cmds = buildInstallCommands(buildTrustUrls("https://renkonos.local"));
    expect(cmds.macos).toContain("http://renkonos.local/api/tls/ca.crt");
    expect(cmds.macos).toContain("security add-trusted-cert");
    expect(cmds.windows).toContain("certutil -addstore");
    expect(cmds.linuxFedora).toContain("update-ca-trust");
    expect(cmds.linuxDebian).toContain("update-ca-certificates");
  });
});
