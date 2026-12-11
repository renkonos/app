import { describe, expect, it } from "bun:test";
import { parseImagesReclaimPercent, staleImageReasons } from "./docker";
import { pathsForFingerprint } from "./fingerprint";

describe("pathsForFingerprint", () => {
  it("returns app roots", () => {
    expect(pathsForFingerprint("app")).toContain("apps");
    expect(pathsForFingerprint("app")).toContain("packages");
    expect(pathsForFingerprint("app")).toContain("bun.lock");
  });

  it("returns sidecar roots", () => {
    const paths = pathsForFingerprint("sidecar", "tts-sidecar");
    expect(paths).toContain("services/tts-sidecar");
    expect(paths).toContain("services/sidecar-common");
  });

  it("rejects sidecar without dir", () => {
    expect(() => pathsForFingerprint("sidecar")).toThrow(/service dir/);
  });
});

describe("parseImagesReclaimPercent", () => {
  it("reads percent from docker system df Images row", () => {
    const df = `TYPE            TOTAL     ACTIVE    SIZE      RECLAIMABLE
Images          147       5         311.2GB   291.6GB (93%)
Containers      5         5         13.94MB   0B (0%)
`;
    expect(parseImagesReclaimPercent(df)).toBe(93);
  });

  it("returns 0 when missing", () => {
    expect(parseImagesReclaimPercent("Local Volumes 1 1 1B 0B")).toBe(0);
  });
});

describe("staleImageReasons", () => {
  it("is empty when clean", () => {
    expect(
      staleImageReasons({ dangling: 0, tiltTags: 0, reclaimPercent: 0 }),
    ).toEqual([]);
  });

  it("flags dangling, tilt spam, and high reclaim", () => {
    expect(
      staleImageReasons({ dangling: 2, tiltTags: 8, reclaimPercent: 70 }),
    ).toEqual([
      "2 dangling image(s)",
      "8 tilt-* tags",
      "images 70% reclaimable",
    ]);
  });

  it("ignores tilt tags below threshold", () => {
    expect(
      staleImageReasons({ dangling: 0, tiltTags: 4, reclaimPercent: 10 }),
    ).toEqual([]);
  });
});
