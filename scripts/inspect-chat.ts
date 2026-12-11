#!/usr/bin/env bun
/**
 * Inspect a dashboard chat conversation directly from Postgres — status,
 * errors, tool calls, and (with --traces) retrieval/generation trace
 * summaries — without going through the authenticated UI or dumping full
 * message/tool-result bodies into the terminal (or an agent's context).
 *
 * Usage:
 *   bun run scripts/inspect-chat.ts <conversationId | dashboard chat URL>
 *   bun run scripts/inspect-chat.ts <target> --traces   # + retrieval/generation trace summaries
 *   bun run scripts/inspect-chat.ts <target> --full     # don't truncate content/tool args
 *   bun run scripts/inspect-chat.ts <target> --tail 5   # only the last N messages
 *   bun run scripts/inspect-chat.ts <target> --json     # raw Message[] JSON (for piping/jq)
 *   bun run scripts/inspect-chat.ts <target> --logs     # + per-tool-call outcome/error from prod service logs
 *
 * --logs correlates each message's traceId against /opt/renkonos's docker
 * compose logs (prod only — dev's `bun run dev` isn't containerized, so
 * there's no log stream to query; the flag warns and no-ops there). This is
 * the only way to see whether an individual tool call errored: toolCalls in
 * the DB never store a result (see ToolCallSchema in packages/core/domain/conversation.ts).
 *
 * DB target: --db <url> if passed, else .env.prod's POSTGRES_PASSWORD (prod,
 * port 5432 — matches scripts/doctor.ts's resolution), else the local dev
 * default (port 5433). Deliberately does NOT trust an ambient
 * process.env.DATABASE_URL — Bun auto-loads the repo's dev-pointed `.env`
 * before this script runs, which would otherwise silently shadow prod.
 */
import { parseArgs } from "node:util";
import { isErr, match } from "@onrails/result";
import type { Message } from "@renkonos/core";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import {
  ConversationRepository,
  type ConversationWithMessages,
  closeStorage,
  getSql,
  initializeStorage,
  QueryTraceRepository,
} from "@renkonos/storage";
import {
  bold,
  cyan,
  dim,
  fromRoot,
  magenta,
  parseEnv,
  red,
  yellow,
} from "./lib";

const DEV_DEFAULT_DATABASE_URL =
  "postgres://postgres:postgres@localhost:5433/postgres";

// Dedicated prod checkout (see the renkonos-deploy skill) — its .env.prod,
// not this checkout's, pins PROD_COMPOSE_FILE/COMPOSE_PROFILES.
const PROD_DIR = "/opt/renkonos";
const LOG_LOOKBACK_BUFFER_MS = 2 * 60_000;

async function resolveComposeFile(): Promise<string> {
  const env = await parseEnv(`${PROD_DIR}/.env.prod`);
  return env.PROD_COMPOSE_FILE || "iac/docker-compose.prod.yml";
}

/** Fetches a service's docker compose logs since `sinceIso`, one string per line. */
async function fetchServiceLogs(
  service: string,
  sinceIso: string,
): Promise<string[]> {
  const composeFile = await resolveComposeFile();
  const proc = Bun.spawn(
    [
      "docker",
      "compose",
      "-f",
      composeFile,
      "--env-file",
      ".env.prod",
      "logs",
      "--no-color",
      "--since",
      sinceIso,
      service,
    ],
    { cwd: PROD_DIR, stdout: "pipe", stderr: "pipe" },
  );
  const [out, err, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(err.trim() || `docker compose logs exited ${exitCode}`);
  }
  return out.split("\n").filter(Boolean);
}

/** Pulls the pino JSON payload out of a docker-compose-prefixed log line. */
function parseLogLine(line: string): Record<string, unknown> | undefined {
  const start = line.indexOf("{");
  if (start === -1) return undefined;
  try {
    return JSON.parse(line.slice(start));
  } catch {
    return undefined;
  }
}

function formatLogEntry(entry: Record<string, unknown>): string {
  const tool = entry.tool ?? "?";
  const outcome = entry.outcome;
  const duration = entry.durationMs != null ? `${entry.durationMs}ms` : "";
  const base = `${tool}${outcome ? ` ${outcome}` : ""}${duration ? ` (${duration})` : ""}`;
  return entry.error ? `${base}: ${entry.error}` : base;
}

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

type Target = { conversationId: string; workspaceId?: string };

/** Accepts either a bare conversation id or a `/w/<workspaceId>/chat?conversation=<id>` URL. */
function parseTarget(arg: string): Target {
  if (!/^https?:\/\//.test(arg)) return { conversationId: arg };
  const url = new URL(arg);
  const conversationId = url.searchParams.get("conversation");
  if (!conversationId) {
    throw new Error(`URL has no ?conversation= param: ${arg}`);
  }
  const workspaceId = url.pathname.match(/\/w\/([^/]+)/)?.[1];
  return { conversationId, workspaceId };
}

async function resolveWorkspaceId(conversationId: string): Promise<string> {
  const rows = await getSql()`
    SELECT workspace_id FROM conversations WHERE id = ${conversationId} LIMIT 1
  `;
  const row = rows[0] as { workspace_id?: string } | undefined;
  if (!row?.workspace_id) {
    throw new Error(`No conversation found with id ${conversationId}`);
  }
  return row.workspace_id;
}

const STATUS_ICON: Record<Message["status"], string> = {
  completed: "✓",
  failed: "✗",
  streaming: "…",
  pending: "·",
  awaiting_approval: "⏸",
  rejected: "⊘",
};

/** Bounds terminal/context output for long content — full text stays in Postgres. */
const truncate = (s: string, max: number): string =>
  s.length <= max
    ? s
    : `${s.slice(0, max).trimEnd()} …(+${s.length - max} chars)`;

function formatToolCalls(
  calls: Message["toolCalls"],
  full: boolean,
): string | null {
  if (!calls || calls.length === 0) return null;
  return calls
    .map((c) => {
      const args = JSON.stringify(c.arguments);
      return `${c.name}(${full ? args : truncate(args, 120)})`;
    })
    .join(", ");
}

async function printTraces(
  traceRepo: QueryTraceRepository,
  traceId: string,
  workspaceId: string,
): Promise<void> {
  const result = await traceRepo.listByTraceId(traceId, workspaceId);
  match(
    result,
    (rows) => {
      for (const t of [...rows].reverse()) {
        if (t.payload.kind === "retrieval") {
          const top = t.payload.hits[0];
          console.log(
            `  ${magenta("trace:")} retrieval "${t.query}" — ${t.payload.hits.length} hit(s)` +
              (top
                ? `, top rerank=${top.rerankScore?.toFixed(3) ?? "n/a"}`
                : ""),
          );
        } else if (t.payload.kind === "generation") {
          console.log(
            `  ${magenta("trace:")} generation model=${t.payload.model ?? "?"} answerLen=${t.payload.answer?.length ?? 0}`,
          );
        } else {
          const dropped =
            t.payload.droppedMessages > 0
              ? ` dropped=${t.payload.droppedMessages}`
              : "";
          const watermark =
            t.payload.watermarkIndex >= 0
              ? ` watermark=${t.payload.watermarkIndex}`
              : "";
          const window = t.payload.contextLength ?? "unset";
          console.log(
            `  ${magenta("trace:")} compaction elided=${t.payload.elidedResults}${dropped}${watermark} ${t.payload.estimatedTokensBefore}→${t.payload.estimatedTokensAfter} tok (window=${window})`,
          );
        }
      }
    },
    (error) => console.log(`  ${red("trace lookup failed:")} ${error.message}`),
  );
}

type CliOptions = {
  traces: boolean;
  full: boolean;
  json: boolean;
  tail?: number;
  db?: string;
  logs: boolean;
  logsService: string;
};

function parseCliArgs(): { target: Target; opts: CliOptions } {
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      traces: { type: "boolean", default: false },
      full: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      tail: { type: "string" },
      db: { type: "string" },
      logs: { type: "boolean", default: false },
      "logs-service": { type: "string", default: "dashboard" },
    },
    allowPositionals: true,
  });

  const arg = positionals[0];
  if (!arg) {
    console.error(
      "Usage: bun run scripts/inspect-chat.ts <conversationId|chatUrl> [--traces] [--full] [--tail N] [--json] [--db <url>] [--logs] [--logs-service <name>]",
    );
    process.exit(1);
  }

  return {
    target: parseTarget(arg),
    opts: {
      traces: values.traces,
      full: values.full,
      json: values.json,
      tail: values.tail ? Number.parseInt(values.tail, 10) : undefined,
      db: values.db,
      logs: values.logs,
      logsService: values["logs-service"],
    },
  };
}

async function connectStorage(
  explicitDbUrl: string | undefined,
): Promise<void> {
  process.env.DATABASE_URL = await resolveDatabaseUrl(explicitDbUrl);
  const loaded = await new SettingsLoader().load();
  if (isErr(loaded)) {
    console.error("Failed to load settings:", loaded.error.message);
    process.exit(1);
  }
  initializeStorage(loaded.value);
}

/** Fetches service logs spanning `messages` and buckets parsed entries by traceId. */
async function fetchLogsByTraceId(
  messages: Message[],
  service: string,
): Promise<Map<string, Record<string, unknown>[]>> {
  const buckets = new Map<string, Record<string, unknown>[]>();
  const timestamps = messages.map((m) => m.createdAt.getTime());
  if (timestamps.length === 0) return buckets;

  const sinceIso = new Date(
    Math.min(...timestamps) - LOG_LOOKBACK_BUFFER_MS,
  ).toISOString();
  const lines = await fetchServiceLogs(service, sinceIso);

  for (const line of lines) {
    const entry = parseLogLine(line);
    if (!entry || typeof entry.traceId !== "string") continue;
    const traceId = entry.traceId;
    const bucket = buckets.get(traceId) ?? [];
    bucket.push(entry);
    buckets.set(traceId, bucket);
  }
  return buckets;
}

async function printMessage(
  m: Message,
  opts: CliOptions,
  traceRepo: QueryTraceRepository,
  workspaceId: string,
  logsByTraceId: Map<string, Record<string, unknown>[]> | undefined,
): Promise<void> {
  const icon = STATUS_ICON[m.status] ?? "?";
  const modelStr = m.model ? `${m.model.provider}/${m.model.modelId}` : "";
  console.log(
    `${dim(`#${m.position}`)} ${icon} ${bold(m.role)} ${dim(modelStr)}`,
  );
  if (m.error) console.log(`  ${red("error:")} ${m.error}`);
  const content = m.content.trim();
  if (content) {
    console.log(`  ${opts.full ? content : truncate(content, 400)}`);
  }
  const toolStr = formatToolCalls(m.toolCalls, opts.full);
  if (toolStr) console.log(`  ${cyan("tools:")} ${toolStr}`);
  if (opts.traces && m.traceId) {
    await printTraces(traceRepo, m.traceId, workspaceId);
  }
  if (logsByTraceId && m.traceId) {
    const entries = logsByTraceId.get(m.traceId) ?? [];
    if (entries.length === 0) {
      console.log(`  ${magenta("logs:")} (no matching log entries)`);
    } else {
      for (const entry of entries) {
        console.log(`  ${magenta("logs:")} ${formatLogEntry(entry)}`);
      }
    }
  }
  console.log("");
}

async function printConversation(
  conv: ConversationWithMessages,
  opts: CliOptions,
  workspaceId: string,
  traceRepo: QueryTraceRepository,
): Promise<void> {
  const shown =
    opts.tail && opts.tail > 0
      ? conv.messages.slice(-opts.tail)
      : conv.messages;

  if (opts.json) {
    console.log(JSON.stringify(shown, null, 2));
    return;
  }

  console.log(
    `${bold(conv.title ?? "(untitled)")} ${dim(`[${conv.id}]`)}\n` +
      `${dim(`workspace ${conv.workspaceId} · ${conv.messages.length} message(s)${opts.tail ? `, showing last ${shown.length}` : ""}`)}\n`,
  );

  let logsByTraceId: Map<string, Record<string, unknown>[]> | undefined;
  if (opts.logs) {
    try {
      logsByTraceId = await fetchLogsByTraceId(shown, opts.logsService);
    } catch (error) {
      console.log(
        `${yellow("--logs skipped:")} ${error instanceof Error ? error.message : String(error)} ` +
          "(only works on the host running /opt/renkonos's docker compose stack)",
      );
    }
  }

  for (const m of shown) {
    await printMessage(m, opts, traceRepo, workspaceId, logsByTraceId);
  }

  const failed = conv.messages.filter((m) => m.status === "failed").length;
  if (failed > 0) {
    console.log(yellow(`${failed} failed message(s) in this conversation.`));
  }
}

async function main() {
  const { target, opts } = parseCliArgs();
  await connectStorage(opts.db);

  const workspaceId =
    target.workspaceId ?? (await resolveWorkspaceId(target.conversationId));
  const conversationRepo = new ConversationRepository();
  const traceRepo = new QueryTraceRepository();

  const result = await conversationRepo.getWithMessages(
    target.conversationId,
    workspaceId,
  );

  await match(
    result,
    async (conv) => {
      if (!conv) {
        console.error(
          `No conversation ${target.conversationId} in workspace ${workspaceId}`,
        );
        process.exitCode = 1;
        return;
      }
      await printConversation(conv, opts, workspaceId, traceRepo);
    },
    async (error) => {
      console.error("Failed to load conversation:", error.message);
      process.exitCode = 1;
    },
  );

  await closeStorage();
}

if (import.meta.main) {
  await main();
  process.exit(process.exitCode ?? 0);
}
