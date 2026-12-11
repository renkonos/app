import { describe, expect, it } from "bun:test";
import { formatCitation } from "./citation";
import {
  citationKey,
  collectCitationTargets,
  verifyCitations,
} from "./citation-verify";

const A = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const B = "3f2504e0-4f89-41d3-9a0c-0305e82c3302";

const searchOutput = {
  results: [
    {
      artifactId: A,
      artifactTitle: "Design notes",
      chunkId: "c1",
      chunkIndex: 4,
      content: "…",
    },
    {
      artifactId: B,
      artifactTitle: "ADR 0007",
      chunkId: "c2",
      chunkIndex: 0,
      content: "…",
    },
  ],
};

describe("collectCitationTargets", () => {
  it("collects every hit a search put in front of the model", () => {
    const targets = collectCitationTargets({ query: "queue" }, searchOutput);
    expect([...targets].sort()).toEqual([`${A}#4`, `${B}#0`]);
  });

  it("inherits the artifact id from the input for bare chunk rows", () => {
    const targets = collectCitationTargets(
      { artifactId: A, fromChunk: 2, toChunk: 3 },
      {
        found: true,
        chunkCount: 9,
        chunks: [
          { id: "c1", index: 2, content: "…", span: null },
          { id: "c2", index: 3, content: "…", span: null },
        ],
      },
    );
    expect([...targets].sort()).toEqual([`${A}#2`, `${A}#3`]);
  });

  it("ignores an index that is not a chunk row", () => {
    const targets = collectCitationTargets(
      { artifactId: A },
      { entities: [{ id: "e1", name: "Alan", index: 3 }] },
    );
    expect([...targets]).toEqual([]);
  });

  it("finds hits nested under an unrelated wrapper", () => {
    const targets = collectCitationTargets(
      {},
      { data: { page: { rows: searchOutput.results } } },
    );
    expect(targets.has(`${A}#4`)).toBe(true);
  });

  it("returns nothing for a tool that surfaced no chunks", () => {
    expect(collectCitationTargets({ name: "x" }, { ok: true }).size).toBe(0);
  });
});

describe("verifyCitations", () => {
  const allowed = new Set([citationKey({ artifactId: A, chunkIndex: 4 })]);

  it("keeps a marker the turn's tool results support", () => {
    const text = `The queue drains in order.${formatCitation({ artifactId: A, chunkIndex: 4 })}`;
    const verdict = verifyCitations(text, allowed);
    expect(verdict.text).toBe(text);
    expect(verdict.kept).toHaveLength(1);
    expect(verdict.dropped).toEqual([]);
  });

  it("drops a cited chunk the tools never returned", () => {
    const verdict = verifyCitations(
      `Ingestion is idempotent [[cite:${A}#99]].`,
      allowed,
    );
    expect(verdict.text).toBe("Ingestion is idempotent.");
    expect(verdict.dropped.map((r) => r.chunkIndex)).toEqual([99]);
  });

  it("drops an invented artifact id while keeping the real one", () => {
    const verdict = verifyCitations(
      `Real [[cite:${A}#4]] and fake [[cite:${B}#4]].`,
      allowed,
    );
    expect(verdict.text).toBe(`Real [[cite:${A}#4]] and fake.`);
    expect(verdict.kept).toHaveLength(1);
    expect(verdict.dropped).toHaveLength(1);
  });

  it("matches ids case-insensitively", () => {
    const verdict = verifyCitations(`x [[cite:${A.toUpperCase()}#4]]`, allowed);
    expect(verdict.dropped).toEqual([]);
  });

  it("leaves an uncited answer untouched", () => {
    const verdict = verifyCitations("No sources needed.", new Set());
    expect(verdict.text).toBe("No sources needed.");
    expect(verdict.kept).toEqual([]);
  });
});
