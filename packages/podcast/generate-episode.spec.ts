import { describe, expect, test } from "bun:test";
import { errAsync, okAsync } from "@onrails/result";
import type { InferenceProvider } from "@renkonos/inference";
import type { SearchResult } from "@renkonos/search";
import { buildContext, type SearchPort } from "./context";
import { generateEpisode, generateScript } from "./generate-episode";

const searchResult = (
  id: string,
  title: string,
  content: string,
  hybridScore: number,
): SearchResult =>
  ({
    chunk: { content },
    artifact: { id, title },
    distance: 0,
    hybridScore,
  }) as unknown as SearchResult;

describe("buildContext", () => {
  test("orders sections by hybridScore, highest first", () => {
    const context = buildContext([
      searchResult("a", "Low", "low content", 0.1),
      searchResult("b", "High", "high content", 0.9),
    ]);
    expect(context.indexOf("High")).toBeLessThan(context.indexOf("Low"));
  });

  test("drops the lowest-scoring sections once the char budget is exceeded", () => {
    const context = buildContext(
      [
        searchResult("a", "Keep", "x".repeat(50), 0.9),
        searchResult("b", "Drop", "y".repeat(50), 0.1),
      ],
      60,
    );
    expect(context).toContain("Keep");
    expect(context).not.toContain("Drop");
  });

  test("always keeps the top-scoring section even if it alone exceeds the budget", () => {
    const context = buildContext(
      [searchResult("a", "Only", "z".repeat(200), 0.9)],
      10,
    );
    expect(context).toContain("Only");
  });
});

const fakeInference = (turns: unknown[]): InferenceProvider =>
  ({
    chat: () => okAsync({ content: JSON.stringify({ turns }) }),
  }) as unknown as InferenceProvider;

const fakeSearch = (results: SearchResult[]): SearchPort => ({
  search: () => okAsync(results),
});

describe("generateScript", () => {
  test("fails when search returns zero results", async () => {
    const outcome = await generateScript({
      query: "q",
      workspaceId: "w",
      searchService: fakeSearch([]),
      inference: fakeInference([]),
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain("No matching content");
  });

  test("fails when search itself errors", async () => {
    const outcome = await generateScript({
      query: "q",
      workspaceId: "w",
      searchService: { search: () => errAsync(new Error("db down")) },
      inference: fakeInference([]),
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain("Search failed");
  });

  test("returns the generated turns on success", async () => {
    const turns = [
      { speaker: "host", text: "Welcome!" },
      { speaker: "guest", text: "Thanks for having me." },
      { speaker: "host", text: "Let's dig in." },
      { speaker: "guest", text: "Sure thing." },
    ];
    const outcome = await generateScript({
      query: "q",
      workspaceId: "w",
      searchService: fakeSearch([searchResult("a", "T", "content", 1)]),
      inference: fakeInference(turns),
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.turns).toHaveLength(4);
  });
});

describe("generateEpisode", () => {
  test("fails fast when the sidecar is unreachable, before any search call", async () => {
    let searchCalled = false;
    const report = await generateEpisode({
      query: "q",
      workspaceId: "w",
      outPath: "/tmp/does-not-matter.mp3",
      searchService: {
        search: () => {
          searchCalled = true;
          return okAsync([]);
        },
      },
      inference: fakeInference([]),
      sidecar: { url: "http://127.0.0.1:1", token: "t" },
    });
    expect(report.ok).toBe(false);
    expect(searchCalled).toBe(false);
    expect(report.error).toContain("TTS sidecar unreachable");
  });
});
