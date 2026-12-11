#!/usr/bin/env bun
/**
 * Re-run a memory_query sandbox `code` snippet in isolation, against real
 * data, without going through a full chat turn. For reproducing a failing
 * script pulled from a conversation's tool call arguments (see
 * `bun run inspect-chat <target> --full` to get the exact `code` string).
 *
 * Usage:
 *   bun run scripts/replay-memory-query.ts --workspace <id> '<code>'
 *   bun run scripts/replay-memory-query.ts --workspace <id> --file snippet.js
 *   echo 'return artifacts.list({ limit: 5 });' | bun run scripts/replay-memory-query.ts --workspace <id>
 *
 * DB target: same prod/dev resolution as inspect-chat.ts (--db to override).
 * Only builds the four AgentToolServices fields memory_query's sandbox
 * actually calls through (searchService, artifactRepo, entityRepo,
 * graphService — see buildHostCalls in memory-query-sandbox.ts); ingestion,
 * extraction, and inference-catalog wiring are irrelevant to a read-only
 * replay and are skipped.
 */
import { parseArgs } from "node:util";
import { isErr } from "@onrails/result";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { GraphService } from "@renkonos/graph";
import { SearchService } from "@renkonos/search";
import {
  ArtifactRepository,
  ChunkRepository,
  closeStorage,
  EmbeddingRepository,
  EntityRepository,
  initializeStorage,
  QueryTraceRepository,
  RelationRepository,
} from "@renkonos/storage";
import { runSandbox } from "../packages/agent-tools/memory-query-sandbox";
import type { AgentToolServices, ToolCtx } from "../packages/agent-tools/types";
import { bold, dim, fromRoot, parseEnv, red } from "./lib";

const DEV_DEFAULT_DATABASE_URL =
  "postgres://postgres:postgres@localhost:5433/postgres";

async function resolveDatabaseUrl(
  explicit: string | undefined,
): Promise<string> {
  if (explicit) return explicit;
  const prodEnv = await parseEnv(fromRoot(".env.prod"));
  if (prodEnv.POSTGRES_PASSWORD) {
    const port = prodEnv.POSTGRES_PORT || "5432";
    return `postgres://postgres:${prodEnv.POSTGRES_PASSWORD}@localhost:${port}/postgres`;
  }
  return DEV_DEFAULT_DATABASE_URL;
}

type CliOptions = {
  workspaceId: string;
  file?: string;
  timeoutMs: number;
  db?: string;
};

function parseCliArgs(): {
  positionalCode: string | undefined;
  opts: CliOptions;
} {
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      workspace: { type: "string" },
      file: { type: "string" },
      timeout: { type: "string" },
      db: { type: "string" },
    },
    allowPositionals: true,
  });

  if (!values.workspace) {
    console.error(
      "Usage: bun run scripts/replay-memory-query.ts --workspace <id> [<code>] [--file <path>] [--timeout ms] [--db <url>]\n" +
        "(code may also be piped on stdin)",
    );
    process.exit(1);
  }

  return {
    positionalCode: positionals[0],
    opts: {
      workspaceId: values.workspace,
      file: values.file,
      timeoutMs: values.timeout ? Number.parseInt(values.timeout, 10) : 3_000,
      db: values.db,
    },
  };
}

async function resolveCode(
  positional: string | undefined,
  file: string | undefined,
): Promise<string> {
  if (file) return Bun.file(file).text();
  if (positional) return positional;
  if (process.stdin.isTTY) {
    console.error(
      "No code given — pass it positionally, via --file, or pipe it on stdin.",
    );
    process.exit(1);
  }
  return new Response(Bun.stdin).text();
}

async function buildServices(dbUrl: string): Promise<AgentToolServices> {
  process.env.DATABASE_URL = dbUrl;
  const loaded = await new SettingsLoader().load();
  if (isErr(loaded)) {
    console.error("Failed to load settings:", loaded.error.message);
    process.exit(1);
  }
  const settings = loaded.value;
  initializeStorage(settings);

  const artifactRepo = new ArtifactRepository();
  const chunkRepo = new ChunkRepository();
  const embeddingRepo = new EmbeddingRepository();
  const entityRepo = new EntityRepository();
  const relationRepo = new RelationRepository();
  const queryTraceRepo = new QueryTraceRepository();

  const searchService = new SearchService(embeddingRepo, chunkRepo, settings, {
    entityRepo,
    relationRepo,
    queryTraceRepo,
  });
  const graphService = new GraphService(entityRepo, relationRepo);

  return {
    searchService,
    artifactRepo,
    entityRepo,
    graphService,
  } as AgentToolServices;
}

async function main() {
  const { positionalCode, opts } = parseCliArgs();
  const code = await resolveCode(positionalCode, opts.file);
  const dbUrl = await resolveDatabaseUrl(opts.db);
  const services = await buildServices(dbUrl);
  const ctx: ToolCtx = { workspaceId: opts.workspaceId };

  console.log(
    `${dim(`workspace ${opts.workspaceId} · timeout ${opts.timeoutMs}ms`)}\n`,
  );

  try {
    const result = await runSandbox({
      code,
      timeoutMs: opts.timeoutMs,
      services,
      ctx,
    });
    console.log(bold("result:"));
    console.log(JSON.stringify(result.result, null, 2));
    if (result.logs.length > 0) {
      console.log(`\n${bold("console.log output:")}`);
      for (const line of result.logs) console.log(`  ${line}`);
    }
    console.log(
      `\n${dim(`${result.durationMs}ms${result.truncated ? " (truncated)" : ""}`)}`,
    );
  } catch (error) {
    console.error(
      `${red("sandbox run failed:")} ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }

  await closeStorage();
}

if (import.meta.main) {
  await main();
  process.exit(process.exitCode ?? 0);
}
