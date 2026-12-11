import { describe, expect, it } from "bun:test";
import { buildCdpEndpoint } from "./cdp";

describe("buildCdpEndpoint", () => {
  it("keeps the endpoint intact when no token is configured", () => {
    expect(buildCdpEndpoint({ cdpEndpoint: "ws://browser:3000" })).toBe(
      "ws://browser:3000/",
    );
  });

  it("sends the token the sidecar validates", () => {
    const url = new URL(
      buildCdpEndpoint({
        cdpEndpoint: "ws://browser:3000",
        cdpToken: "sidecar-token",
      }),
    );
    expect(url.searchParams.get("token")).toBe("sidecar-token");
    expect(url.host).toBe("browser:3000");
    expect(url.protocol).toBe("ws:");
  });

  it("url-encodes a token with query-hostile characters", () => {
    const token = "a b&c=d";
    const built = buildCdpEndpoint({
      cdpEndpoint: "ws://browser:3000",
      cdpToken: token,
    });
    expect(built).not.toContain("a b&c=d");
    expect(new URL(built).searchParams.get("token")).toBe(token);
  });

  it("keeps a path and preexisting query on the endpoint", () => {
    const url = new URL(
      buildCdpEndpoint({
        cdpEndpoint: "ws://browser:3000/devtools?blockAds=true",
        cdpToken: "t",
      }),
    );
    expect(url.pathname).toBe("/devtools");
    expect(url.searchParams.get("blockAds")).toBe("true");
    expect(url.searchParams.get("token")).toBe("t");
  });

  it("throws rather than building a bad url when the endpoint is absent", () => {
    expect(() => buildCdpEndpoint({})).toThrow(
      "buildCdpEndpoint called without a cdpEndpoint",
    );
  });
});
