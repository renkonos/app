import { describe, expect, test } from "bun:test";
import { getTableColumns } from "drizzle-orm";
import { chunks } from "../schema";
import { hydratedChunkColumns } from "./chunk";

describe("hydratedChunkColumns", () => {
  test("is every chunk column except the generated content_tsv", () => {
    const all = Object.keys(getTableColumns(chunks));
    expect(all).toContain("contentTsv");
    expect(Object.keys(hydratedChunkColumns).sort()).toEqual(
      all.filter((key) => key !== "contentTsv").sort(),
    );
  });
});
