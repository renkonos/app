import { describe, expect, it } from "bun:test";
import { fromPromise, okAsync } from "@onrails/result";
import { runSandbox } from "./memory-query-sandbox";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";
const ARTIFACT_ID = "11111111-1111-4111-8111-111111111111";
const ENTITY_ID = "22222222-2222-4222-8222-222222222222";
const RELATION_ID = "33333333-3333-4333-8333-333333333333";

const ctx: ToolCtx = { workspaceId: TEST_WORKSPACE_ID };

const artifact = {
  id: ARTIFACT_ID,
  type: "note",
  title: "Ada's Notes",
  content: "Ada Lovelace wrote the first algorithm.",
  metadata: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
};

const entity = { id: ENTITY_ID, name: "Ada Lovelace", type: "Person" };

const services = {
  searchService: {
    search: () =>
      okAsync([
        {
          artifact,
          chunk: { id: "chunk-1", index: 0, content: artifact.content },
          distance: 0.1,
        },
      ]),
    searchWithGraphContext: () =>
      okAsync({ results: [], graphContext: undefined }),
  },
  artifactRepo: {
    listPaginated: () => okAsync({ items: [artifact], total: 1 }),
    findById: () => okAsync(artifact),
    aggregate: () =>
      okAsync({
        groups: [
          { key: "note", count: 2 },
          { key: "web_page", count: 1 },
        ],
        total: 3,
        truncated: false,
      }),
    listWindow: () => okAsync({ items: [artifact], total: 1 }),
  },
  entityRepo: {
    findByName: () => okAsync(entity),
  },
  graphService: {
    getNeighborhood: () =>
      okAsync({
        entity,
        relations: [
          {
            relation: {
              id: RELATION_ID,
              type: "WORKS_ON",
              weight: 1,
              confidence: 0.9,
              validFrom: null,
              validTo: null,
            },
            direction: "out" as const,
            neighbor: {
              id: "neighbor-1",
              name: "Analytical Engine",
              type: "Project",
            },
          },
        ],
      }),
    getEvidence: () =>
      okAsync([
        {
          artifact,
          chunk: { id: "chunk-1", content: artifact.content },
        },
      ]),
  },
} as unknown as AgentToolServices;

const run = (code: string, timeoutMs = 3_000) =>
  runSandbox({ code, timeoutMs, services, ctx });

describe("memory_query sandbox", () => {
  it("artifacts.search maps to executeArtifactSearch", async () => {
    const out = await run(
      `return artifacts.search({ query: "ada", limit: 5 });`,
    );
    const results = out.result as {
      results: { artifactTitle: string }[];
      artifacts: { id: string; type: string; title: string; snippet: string }[];
      total: number;
    };
    expect(results.results[0]?.artifactTitle).toBe("Ada's Notes");
    // The `{ artifacts, total }` alias memory-query.ts's docs used to (wrongly)
    // claim was the only shape (#351) — kept working alongside `results`.
    expect(results.artifacts[0]).toEqual({
      id: ARTIFACT_ID,
      type: "note",
      title: "Ada's Notes",
      snippet: "Ada Lovelace wrote the first algorithm.",
    });
    expect(results.total).toBe(1);
  });

  it("artifacts.list maps to executeArtifactList", async () => {
    const out = await run("return artifacts.list();");
    const listed = out.result as { total: number };
    expect(listed.total).toBe(1);
  });

  it("artifacts.list accepts a later option without a positional placeholder for an earlier one", async () => {
    const out = await run("return artifacts.list({ limit: 5 });");
    const listed = out.result as { total: number };
    expect(listed.total).toBe(1);
  });

  it("artifacts.aggregate answers a per-type count in one SDK call", async () => {
    let calls = 0;
    const countingServices = {
      ...services,
      artifactRepo: {
        ...(services.artifactRepo as unknown as Record<string, unknown>),
        aggregate: () => {
          calls += 1;
          return okAsync({
            groups: [{ key: "note", count: 2 }],
            total: 2,
            truncated: false,
          });
        },
      },
    } as unknown as AgentToolServices;
    const out = await runSandbox({
      code: `return artifacts.aggregate({ groupBy: "type" });`,
      timeoutMs: 3_000,
      services: countingServices,
      ctx,
    });
    expect(out.result).toEqual({
      groups: [{ key: "note", count: 2 }],
      total: 2,
      truncated: false,
    });
    expect(calls).toBe(1);
  });

  it("artifacts.window maps to executeArtifactWindow", async () => {
    const out = await run(
      `return artifacts.window({ since: "2025-01-01", limit: 500 });`,
    );
    const win = out.result as { total: number; truncated: boolean };
    expect(win.total).toBe(1);
    expect(win.truncated).toBe(false);
  });

  it("artifacts.get maps to executeArtifactGet", async () => {
    const out = await run(`return artifacts.get("${ARTIFACT_ID}");`);
    const got = out.result as { found: boolean; artifact: { title: string } };
    expect(got.found).toBe(true);
    expect(got.artifact.title).toBe("Ada's Notes");
  });

  it("graph.search maps to executeGraphSearch", async () => {
    const out = await run(`return graph.search("Ada Lovelace");`);
    const found = out.result as { found: boolean; entity: { name: string } };
    expect(found.found).toBe(true);
    expect(found.entity.name).toBe("Ada Lovelace");
  });

  it("graph.neighborhood maps to executeGraphGetNeighborhood", async () => {
    const out = await run(`return graph.neighborhood("${ENTITY_ID}");`);
    const n = out.result as { relations: { neighbor: { name: string } }[] };
    expect(n.relations[0]?.neighbor.name).toBe("Analytical Engine");
  });

  it("graph.neighborhood takes asOf as a trailing argument", async () => {
    const asOfServices = {
      ...services,
      graphService: {
        ...(services.graphService as unknown as Record<string, unknown>),
        getNeighborhood: () =>
          okAsync({
            entity,
            relations: [
              {
                relation: {
                  id: RELATION_ID,
                  type: "WORKS_ON",
                  weight: 1,
                  confidence: 0.9,
                  validFrom: null,
                  validTo: new Date("2023-01-01T00:00:00.000Z"),
                },
                direction: "out" as const,
                neighbor: {
                  id: "neighbor-1",
                  name: "Analytical Engine",
                  type: "Project",
                },
              },
            ],
          }),
      },
    } as unknown as AgentToolServices;
    const runAsOf = (code: string) =>
      runSandbox({ code, timeoutMs: 3_000, services: asOfServices, ctx });

    const past = await runAsOf(
      `return graph.neighborhood("${ENTITY_ID}", "2022-01-01T00:00:00.000Z").relations.length;`,
    );
    const now = await runAsOf(
      `return graph.neighborhood("${ENTITY_ID}", "${new Date().toISOString()}").relations.length;`,
    );

    expect(past.result).toBe(1);
    expect(now.result).toBe(0);
  });

  it("evidence.get maps to executeGraphGetEvidence", async () => {
    const out = await run(`return evidence.get("${RELATION_ID}");`);
    const e = out.result as { evidence: { artifactTitle: string }[] };
    expect(e.evidence[0]?.artifactTitle).toBe("Ada's Notes");
  });

  it("combines multiple SDK calls in one script", async () => {
    const out = await run(`
      const found = graph.search("Ada Lovelace");
      const hood = graph.neighborhood(found.entity.id);
      return { entityType: found.entity.type, neighborCount: hood.relations.length };
    `);
    expect(out.result).toEqual({ entityType: "Person", neighborCount: 1 });
  });

  it("captures console.log output", async () => {
    const out = await run(`console.log("hello", 42); return 1;`);
    expect(out.logs).toEqual(["hello 42"]);
  });

  it("aborts an infinite loop within budget", async () => {
    const start = Date.now();
    await expect(run("while (true) {}", 300)).rejects.toThrow();
    expect(Date.now() - start).toBeLessThan(3_000);
  });

  it("surfaces a thrown error as a rejected run", async () => {
    await expect(run(`throw new Error("boom");`)).rejects.toThrow(/boom/);
  });

  it("surfaces an SDK error thrown by the executor", async () => {
    const failingServices = {
      entityRepo: {
        findByName: () => {
          throw new Error("db down");
        },
      },
    } as unknown as AgentToolServices;
    await expect(
      runSandbox({
        code: `return graph.search("x");`,
        timeoutMs: 3_000,
        services: failingServices,
        ctx,
      }),
    ).rejects.toThrow();
  });

  it("truncates an oversized result and flags truncated", async () => {
    const out = await run(`return { big: "x".repeat(300 * 1024) };`);
    expect(out.truncated).toBe(true);
    expect(typeof out.result).toBe("string");
  });

  it("caps guest log volume and marks the drop", async () => {
    const out = await run(`
      for (let i = 0; i < 500; i++) console.log("x".repeat(5000));
      return 1;
    `);
    const dropped = out.logs.filter((l) => l.startsWith("[logs truncated:"));
    expect(dropped).toHaveLength(1);
    expect(out.logs.length).toBeLessThan(200);
    for (const line of out.logs) expect(line.length).toBeLessThan(1_100);
  });

  it("keeps host diagnostics after the guest exhausts its log budget", async () => {
    const noisyServices = {
      ...services,
      artifactRepo: {
        listPaginated: () => okAsync({ items: [], total: 0 }),
        distinctTypes: () => okAsync(["daily-journal"]),
        findById: () => okAsync(artifact),
      },
    } as unknown as AgentToolServices;
    const out = await runSandbox({
      code: `for (let i = 0; i < 500; i++) console.log("noise");
             artifacts.list({ type: "journal" });
             return 1;`,
      timeoutMs: 3_000,
      services: noisyServices,
      ctx,
    });
    expect(out.logs.join("\n")).toContain('type "journal" matched 0');
  });

  it("stops a runaway SDK loop at the call budget", async () => {
    let calls = 0;
    const countingServices = {
      ...services,
      artifactRepo: {
        listPaginated: () => {
          calls += 1;
          return okAsync({ items: [artifact], total: 1_000_000 });
        },
        findById: () => okAsync(artifact),
      },
    } as unknown as AgentToolServices;
    await expect(
      runSandbox({
        code: `for (let i = 0; i < 5000; i++) artifacts.list({ limit: 1, offset: i });
               return "never";`,
        timeoutMs: 10_000,
        services: countingServices,
        ctx,
      }),
    ).rejects.toThrow(/exceeded \d+ SDK calls/);
    expect(calls).toBeLessThanOrEqual(300);
  });

  it("reports the guest line number for a thrown error", async () => {
    await expect(run(`const a = 1;\nthrow new Error("boom");`)).rejects.toThrow(
      /boom \(.*\)/,
    );
  });

  it("has no access to fetch, Bun, process, or require", async () => {
    const out = await run(
      "return [typeof fetch, typeof Bun, typeof process, typeof require];",
    );
    expect(out.result).toEqual([
      "undefined",
      "undefined",
      "undefined",
      "undefined",
    ]);
  });
});

describe("memory_query sandbox: serialization", () => {
  it("keeps the next run intact when the previous one hits the wall-clock backstop", async () => {
    // The backstop resolves the *caller* early; the queue slot must stay held
    // until the QuickJS computation actually aborts, or this second run would
    // reconfigure a runtime that is still executing.
    const stuck = run("while (true) {}", 200);
    const next = run("return artifacts.list().total;", 3_000);
    await expect(stuck).rejects.toThrow();
    const out = await next;
    expect(out.result).toBe(1);
    expect(out.truncated).toBe(false);
  });

  it("holds the queue slot past the backstop until the run really settles", async () => {
    // A hung *host* call is the deterministic version of the overrun: no
    // bytecode is executing, so the interrupt handler can't fire and the
    // backstop is guaranteed to win the race.
    let released = false;
    const slowServices = {
      ...services,
      entityRepo: {
        findByName: () =>
          okAsync(entity).andThen(() =>
            fromPromise(
              new Promise<typeof entity>((resolve) =>
                setTimeout(() => {
                  released = true;
                  resolve(entity);
                }, 3_000),
              ),
              (e) => e as Error,
            ),
          ),
      },
    } as unknown as AgentToolServices;

    const stuck = runSandbox({
      code: `return graph.search("Ada Lovelace");`,
      timeoutMs: 200,
      services: slowServices,
      ctx,
    });
    await expect(stuck).rejects.toThrow(/timed out/);
    expect(released).toBe(false);

    await run("return artifacts.list().total;", 3_000);
    expect(released).toBe(true);
  }, 15_000);
});

type ListPaginatedOpts = { type?: string };

describe("memory_query sandbox: host diagnostics", () => {
  /** Zero hits for a type filter, with other types present in the workspace. */
  const emptyTypeServices = {
    ...services,
    artifactRepo: {
      listPaginated: (_ws: string, opts?: ListPaginatedOpts) =>
        opts?.type
          ? okAsync({ items: [], total: 0 })
          : okAsync({ items: [artifact], total: 1 }),
      distinctTypes: () => okAsync(["daily-journal", "memory"]),
      findById: () => okAsync(artifact),
    },
  } as unknown as AgentToolServices;

  it("surfaces a wrong type filter even when the program discards the result", async () => {
    // The observed failure: the program keeps only `artifacts`, throwing away
    // the `availableTypes` that would have corrected it. The note has to
    // arrive via `logs`, which memory_query returns regardless.
    const result = await runSandbox({
      code: `const { artifacts: found } = artifacts.list({ type: "journal" });
             return found.length;`,
      timeoutMs: 3_000,
      services: emptyTypeServices,
      ctx,
    });
    const logs = result.logs.join("\n");
    expect(logs).toContain('type "journal" matched 0');
    expect(logs).toContain("daily-journal");
  });

  it("warns when a window dropped rows the program will never see", async () => {
    const clippedServices = {
      ...services,
      artifactRepo: {
        ...(services.artifactRepo as unknown as Record<string, unknown>),
        listWindow: () => okAsync({ items: [artifact], total: 900 }),
      },
    } as unknown as AgentToolServices;
    const result = await runSandbox({
      code: `const { artifacts: rows } = artifacts.window({ limit: 1 });
             return rows.length;`,
      timeoutMs: 3_000,
      services: clippedServices,
      ctx,
    });
    expect(result.logs.join("\n")).toContain(
      "[artifacts.window] returned 1 of 900",
    );
  });

  it("steers a partial listing at aggregate/window rather than an offset loop", async () => {
    const partialServices = {
      ...services,
      artifactRepo: {
        ...(services.artifactRepo as unknown as Record<string, unknown>),
        listPaginated: () => okAsync({ items: [artifact], total: 400 }),
      },
    } as unknown as AgentToolServices;
    const result = await runSandbox({
      code: "return artifacts.list({ limit: 1 }).total;",
      timeoutMs: 3_000,
      services: partialServices,
      ctx,
    });
    const note =
      result.logs.find((l) => l.startsWith("[artifacts.list]")) ?? "";
    expect(note).toContain("artifacts.aggregate");
    expect(note).toContain("artifacts.window");
  });

  it("stays quiet when the listing was complete", async () => {
    const result = await run("return artifacts.list({}).total;");
    const notes = result.logs.filter((l) => l.startsWith("[artifacts.list]"));
    expect(notes).toHaveLength(0);
  });

  it("surfaces artifacts.search's hit count even when the program discards the result", async () => {
    // Mirrors the type-filter case above: a program that keeps only the
    // mapped array still gets the count/distance signal via `logs`.
    const result = await runSandbox({
      code: `const { results } = artifacts.search({ query: "ada" });
             return results.map((r) => r.artifactTitle);`,
      timeoutMs: 3_000,
      services,
      ctx,
    });
    const note =
      result.logs.find((l) => l.startsWith("[artifacts.search]")) ?? "";
    expect(note).toContain('"ada" → 1 hit(s)');
    expect(note).toContain("best distance 0.100");
  });

  it("notes that graph.search is an exact-name lookup on a miss, even when discarded", async () => {
    const missServices = {
      ...services,
      entityRepo: { findByName: () => okAsync(null) },
    } as unknown as AgentToolServices;
    const result = await runSandbox({
      code: `graph.search("who runs the ingestion queue");
             return "done";`,
      timeoutMs: 3_000,
      services: missServices,
      ctx,
    });
    const note = result.logs.find((l) => l.startsWith("[graph.search]")) ?? "";
    expect(note).toContain("exact entity name/alias lookup");
  });

  it("stays quiet on a graph.search hit", async () => {
    const result = await run(`return graph.search("Ada Lovelace");`);
    const notes = result.logs.filter((l) => l.startsWith("[graph.search]"));
    expect(notes).toHaveLength(0);
  });
});
