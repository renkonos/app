import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import { runSandboxSafe } from "./memory-query-sandbox";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

/**
 * The sandbox's budget covers real work, not just interpretation: each
 * `artifacts.*` / `graph.*` call is a round trip to Postgres, and the system
 * prompt now steers exactly the widest jobs here ("summarize everything since
 * X") to keep them off long chains of separate tool calls. A 10s ceiling made
 * this the tightest budget in the tool set on the path most likely to need the
 * most time. Still well inside `settings.agent.toolTimeoutMs` (120s), which
 * remains the outer bound.
 */
const MAX_TIMEOUT_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 10_000;

export const memoryQueryDescription =
  "Run a short JavaScript program in a read-only sandbox against a safe " +
  "retrieval SDK — use this instead of several separate artifact_search / " +
  "graph_search / graph_get_neighborhood / graph_get_evidence calls when a " +
  "task needs to combine or loop over their results. The sandbox has no " +
  "filesystem, network, or subprocess access. Available synchronously (no " +
  "await needed): artifacts.search({query, type?, limit?, asOf?}) -> " +
  "{ results: [{artifactId, artifactTitle, artifactType, createdAt, " +
  "occurredAt, chunkId, chunkIndex, content, distance, sourceTrust, lexicalScore?, graphScore?}], " +
  "graphContext? } — `results` is the canonical field (per-chunk hits, not " +
  "per-artifact); also carries an `artifacts`/`total` alias " +
  "(`{id, type, title, snippet}` per hit) for convenience, but `results` " +
  "has the full detail and is what to read first — before concluding a " +
  "search found nothing, console.log the raw return value rather than " +
  "assuming a field name, " +
  "artifacts.list({type?, search?, limit?, offset?}) -> " +
  "{ artifacts: [{id, type, title, createdAt}], total, availableTypes? } " +
  "(NOT a bare array — destructure the `artifacts` field before mapping; " +
  "all fields optional, so pass e.g. `{ limit: 50 }` alone to skip " +
  "type/search without needing positional placeholders; `limit` caps at " +
  "100 and rejects anything higher; types are " +
  "free-form per workspace, not a fixed set — if `type` matches zero " +
  "artifacts, `availableTypes` lists what actually exists so you can " +
  "retry with the right value instead of reporting the workspace empty), " +
  "artifacts.aggregate({groupBy: 'type'|'createdAt:day'|'createdAt:week'|" +
  "'createdAt:month'|'occurredAt:day'|'occurredAt:week'|'occurredAt:month', " +
  "since?, until?, types?, search?, timeField?}) -> " +
  "{ groups: [{key, count}], total, truncated }, " +
  "artifacts.window({since?, until?, types?, search?, timeField?, limit?}) " +
  "-> { artifacts: [{id, type, title, createdAt, occurredAt}], total, " +
  "truncated } (`limit` defaults to 200, caps at 1000), " +
  "— on both, `timeField: 'occurred'` (and the `occurredAt:*` groupings) " +
  "read when the content is about rather than when it was ingested, so a " +
  "2019 journal imported last week counts as 2019; artifacts with no known " +
  "event date fall back to their ingest date, " +
  "artifacts.get(id, maxChars?), graph.search(query, type?), " +
  "graph.neighborhood(entity_id, asOf?) — immediate connections only; pass " +
  "an ISO 8601 `asOf` to get the relations that were valid at that instant " +
  "instead of now, " +
  "graph.subgraph(entity_id, hops?, asOf?) -> { seed, entities: [{id, name, " +
  "type}], relations: [{relationId, type, fromId, toId, weight, confidence, " +
  "former, validFrom?, validTo?}] } — everything within `hops` edges of the " +
  "seed (1-4, default 2) in ONE call; prefer this over calling " +
  "graph.neighborhood again on each neighbor's id, which costs a round trip " +
  "per entity and exhausts the call budget on large graphs. Edges are " +
  "returned only when both endpoints are inside the walked set, and carry " +
  "raw fromId/toId rather than a seed-relative direction, " +
  "evidence.get(relation_id), and " +
  "console.log(...) for diagnostics. Do not write an `offset += limit` " +
  "pagination loop: a 'how many / how many per X' question is one " +
  "artifacts.aggregate call, and 'everything since X' is one " +
  "artifacts.window call — each runs as a single database query, where the " +
  "loop costs one round trip per 100 rows. A program may make at most 300 " +
  "SDK calls; page with artifacts.list only for rows past a window you have " +
  "already sized with `total`. " +
  "Write plain (non-async) code and end " +
  "with `return <a JSON-serializable value>`. `artifacts`/`graph`/`evidence` " +
  "are pre-defined sandbox globals — do not declare a local variable with " +
  "the same name as one you're calling (e.g. `const artifacts = " +
  "artifacts.list(...)` throws, since the local declaration shadows the " +
  "global before it's assigned); bind results to a different name instead, " +
  'e.g. `const { artifacts: list } = artifacts.list({ type: "daily-journal" }); ' +
  "return list.map(a => a.title);`.";

export const memoryQueryInput = z.object({
  code: z
    .string()
    .min(1)
    .max(20_000)
    .describe(
      "JavaScript program run in a read-only sandbox. Has access to " +
        "`artifacts` (search/list/get), `graph` " +
        "(search/neighborhood/subgraph), " +
        "`evidence` (get) — no filesystem, network, or subprocess access. " +
        "Return a JSON-serializable value.",
    ),
  timeoutMs: z
    .number()
    .int()
    .positive()
    .max(MAX_TIMEOUT_MS)
    .optional()
    .default(DEFAULT_TIMEOUT_MS)
    .describe(
      `Wall-clock budget in ms (default ${DEFAULT_TIMEOUT_MS}, max ${MAX_TIMEOUT_MS})`,
    ),
});

export type MemoryQueryInput = z.infer<typeof memoryQueryInput>;

export const memoryQueryOutput = z.object({
  result: z.unknown().describe("The script's returned value"),
  logs: z.array(z.string()).optional().describe("console.log output, in order"),
  truncated: z.boolean().default(false),
  durationMs: z.number().nonnegative(),
});

export type MemoryQueryOutput = z.infer<typeof memoryQueryOutput>;

export const executeMemoryQuery = (
  args: MemoryQueryInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<MemoryQueryOutput, Error> =>
  runSandboxSafe({
    code: args.code,
    timeoutMs: args.timeoutMs,
    services,
    ctx,
  }).map((run) => ({
    result: run.result,
    logs: run.logs,
    truncated: run.truncated,
    durationMs: run.durationMs,
  }));

export const memoryQuery = defineTool({
  name: "memory_query",
  description: memoryQueryDescription,
  input: memoryQueryInput,
  output: memoryQueryOutput,
  writes: false,
  mutating: false,
  // The description teaches the SDK in prose; these pin the three things it
  // can't: no `await`, the `{ artifacts }`/`{ results }` envelope must be
  // destructured before mapping, and the program has to `return` its value.
  inputExamples: [
    {
      code: [
        "const { groups, total } = artifacts.aggregate({",
        '  groupBy: "createdAt:month",',
        '  since: "2026-01-01T00:00:00Z",',
        "});",
        "return { total, months: groups };",
      ].join("\n"),
    },
    {
      code: [
        'const { results } = artifacts.search({ query: "deploy runbook", limit: 5 });',
        "return results.map((r) => ({",
        "  title: r.artifactTitle,",
        "  entities: graph.search(r.artifactTitle).found ? 1 : 0,",
        "}));",
      ].join("\n"),
    },
  ],
  execute: executeMemoryQuery,
});
