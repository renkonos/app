import { describe, expect, it, test } from "bun:test";
import {
  citedArtifactIds,
  linkCitations,
  parseCitationHref,
} from "./citation-links";

const A = "8d46709f-411e-4c23-8fb1-29662b9a8174";
const B = "e2e5a295-b1ca-4603-909f-f6f9a1944f55";

describe("linkCitations", () => {
  it("numbers chips by first appearance of each artifact", () => {
    expect(
      linkCitations(
        `Outage. [[cite:${A}#0]]\nWaiting. [[cite:${B}#0]]\nBlocked. [[cite:${B}#2]] [[cite:${A}#1]]`,
      ),
    ).toBe(
      `Outage. [1](#cite:${A}/0)\nWaiting. [2](#cite:${B}/0)\nBlocked. [2](#cite:${B}/2) [1](#cite:${A}/1)`,
    );
  });

  it("hides a marker that is still streaming", () => {
    expect(linkCitations(`Outage. [[cite:${A.slice(0, 12)}`)).toBe("Outage. ");
    expect(linkCitations(`Outage. [[cite:${A}#0]`)).toBe("Outage. ");
  });

  it("leaves text without markers alone", () => {
    expect(linkCitations("No sources [here](https://x.test).")).toBe(
      "No sources [here](https://x.test).",
    );
  });
});

test("citedArtifactIds lists each source once, in chip order", () => {
  expect(
    citedArtifactIds(`[[cite:${B}#0]] [[cite:${A}#1]] [[cite:${B}#2]]`),
  ).toEqual([B, A]);
});

describe("parseCitationHref", () => {
  it("round-trips a chip href", () => {
    expect(parseCitationHref(`#cite:${A}/3`)).toEqual({
      artifactId: A,
      chunkIndex: 3,
    });
  });

  it.each([undefined, "https://x.test", "#cite:nope/1", `#cite:${A}`])(
    "ignores %p",
    (href) => {
      expect(parseCitationHref(href)).toBeUndefined();
    },
  );
});
