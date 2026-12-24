import { expect, test } from "bun:test";
import { fieldChanges } from "./approval-changes";

const current = {
  title: "Push tokens",
  type: "document",
  metadata: { owner: "Mere", sourceTrust: "upload" },
};

test("shows only the fields that change", () => {
  expect(
    fieldChanges(
      { artifactId: "a1", title: "Push tokens, fixed", type: "document" },
      current,
    ),
  ).toEqual([
    { field: "title", before: "Push tokens", after: "Push tokens, fixed" },
  ]);
});

test("shows the metadata keys that the replacement would remove", () => {
  expect(
    fieldChanges({ metadata: { owner: "Priya", status: "fixed" } }, current),
  ).toEqual([
    { field: "metadata.owner", before: "Mere", after: "Priya" },
    { field: "metadata.sourceTrust", before: "upload" },
    { field: "metadata.status", after: "fixed" },
  ]);
});

test("without the current values it still shows what would be written", () => {
  expect(fieldChanges({ title: "New" }, undefined)).toEqual([
    { field: "title", after: "New" },
  ]);
  expect(fieldChanges("not an object", current)).toEqual([]);
});
