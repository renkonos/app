import { expect, test } from "bun:test";
import {
  activitySummary,
  toolCopy,
  toolOutcome,
  toolSubject,
} from "./tool-copy";

test("a tool from an MCP server gets readable words from its name", () => {
  expect(toolCopy("linear__list_issues").done).toBe("Ran linear list issues");
});

test.each([
  ["artifact_search", { query: " SDK-482 " }, "SDK-482"],
  ["web_fetch", { url: "https://www.stripe.com/docs/" }, "stripe.com/docs"],
  ["artifact_search", { query: "" }, undefined],
  ["artifact_search", undefined, undefined],
  ["linear__list_issues", { query: "x" }, undefined],
])("the subject of %s %j is %p", (name, input, expected) => {
  expect(toolSubject({ name, input })).toBe(expected);
});

test.each([
  [{ results: [] }, "0 results"],
  [{ results: [1] }, "1 result"],
  [{ found: false }, "No match"],
  [{ found: true }, undefined],
  ["plain text", undefined],
])("the outcome of %j is %p", (output, expected) => {
  expect(toolOutcome(output)).toBe(expected);
});

test("the summary names each kind of step once", () => {
  expect(
    activitySummary(["artifact_search", "artifact_search", "graph_search"]),
  ).toBe("Searched sources, looked up an entity");
  expect(activitySummary([])).toBe("");
});
