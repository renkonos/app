---
name: renkonos-inspect-chat
description: >
  Inspect a dashboard chat conversation (status, errors, tool calls, retrieval
  traces) directly from Postgres, in prod or dev. Use when the user asks to
  check/debug/inspect a chat, conversation, or session — especially by
  pasting a dashboard chat URL — or asks why a turn failed/stalled.
---

# renkonos-inspect-chat

**Run it via `bun cli inspect-chat` (`packages/cli`), never ad hoc
`docker exec ... psql`.** It wraps `ConversationRepository` +
`QueryTraceRepository`, truncates content by default so output stays
token-bounded, and resolves prod vs dev Postgres automatically.

## Usage

```bash
bun cli inspect-chat <conversationId | dashboard chat URL> [flags]
```

Accepts either a bare conversation UUID or a full URL like
`https://renkonos.local/w/<workspaceId>/chat?conversation=<id>` — paste the URL
straight from the user, no need to extract the id by hand.

Flags:
- `--traces` — append retrieval/generation `query_traces` summaries per message (top rerank score, hit count, model, answer length). Use this first when diagnosing a failed/degraded turn.
- `--full` — don't truncate message content / tool-call args (default caps at ~400/120 chars).
- `--tail N` — only the last N messages (default: whole conversation).
- `--json` — raw `Message[]` JSON, for piping to `jq`.
- `--db <url>` — explicit DB override. Only override; the script never trusts an ambient `DATABASE_URL` (see below).

## From another LAN machine

Postgres is intentionally loopback-only on the host (see `renkonos-deploy`
skill — nothing off-host should reach it directly), so there's no local DB
to query from a laptop or another box on the LAN. Don't tunnel the Postgres
port out to run the script locally, either — `/opt/renkonos` is the ref
that's actually deployed, and `.env.prod`'s credentials live only there.

Run the same command over SSH on the host instead. `scripts/prod.sh` wraps
that (deploy dir, compose file, `--env-file`) so it's one line:

```bash
./scripts/prod.sh inspect-chat <conversationId | URL> --traces   # → bun cli inspect-chat …
./scripts/prod.sh trace <traceId> [since]   # service logs for one turn
./scripts/prod.sh --help                    # logs / doctor / health / ps / ref / replay
```

It ssh's to `Host renkonos` (override with `RENKONOS_PROD_HOST`), so
`~/.ssh/config` needs that entry pointed at the box — `renkonos.local` resolves via
mDNS/avahi, the LAN IP works too. Nothing about the script itself changes,
only where it runs.

**Host prerequisite:** `bun` must be on the *non-interactive* SSH PATH. The
distro `~/.bashrc` early-returns for non-interactive shells, and `bun run
<script>` re-shells, so exporting PATH in the outer ssh command isn't enough
on its own. Fix once with a symlink: `sudo ln -sf $HOME/.bun/bin/bun
/usr/local/bin/bun`.

## DB resolution (prod vs dev)

No flag → resolves prod (`.env.prod`'s `POSTGRES_PASSWORD`, port 5432) if
`.env.prod` is present at the repo root, else falls back to local dev
(port 5433). This mirrors `scripts/doctor.ts`'s port convention.

**Footgun already fixed in the script, don't reintroduce it:** Bun
auto-loads the repo root's dev-pointed `.env` (`DATABASE_URL=...5433...`)
into `process.env` before any script code runs. Checking
`process.env.DATABASE_URL` as an "did the user override this" signal is
therefore broken — it's always already set. The script deliberately ignores
ambient `DATABASE_URL` and only accepts an override via the explicit `--db`
flag.

## Diagnosing a failed/stalled turn

1. `bun cli inspect-chat <target> --traces` — scan for `status: failed` /
   `error:` lines, and for `⏸ awaiting_approval` if a tool approval is stuck.
2. If a `retrieval` trace exists but no `generation` trace followed it, the
   model retrieved successfully but stalled mid-tool-call without
   synthesizing a final answer — see `turn.ts`'s `stalledOnToolCalls` guard
   in `apps/dashboard/src/server/agent/turn.ts`. This is usually transient
   (iteration cap hit); a user retry commonly succeeds.
3. For deeper retrieval-quality issues (bad hits, fusion/rerank problems)
   rather than turn-loop failures, switch to the `renkonos-pipeline-trace`
   skill — it covers the ingest→chunk→embed→extract→search→fusion pipeline
   this script doesn't inspect.

## Tool call results/errors aren't in the DB — check service logs

A message's persisted `toolCalls` (what this script prints under `tools:`)
only stores each call's `id`/`name`/`arguments` (`ToolCallSchema` in
`packages/core/domain/conversation.ts`) — never its result or whether it errored.
When an assistant turn made several tool calls and you need to know which
*one* failed (not just that the turn as a whole succeeded/failed), the DB
genuinely can't answer that — `--traces` only covers `memory_search`/
`artifact_search` retrieval+generation summaries, not every tool.

Instead, grep the app service's structured logs for the message's `traceId`
(shown by this script next to each assistant message once you pass
`--json`, or visible as `trace:` lines' implicit context under `--traces`).
Tools that log their own outcome (e.g. `memory_query`'s sandbox runs in
`packages/agent-tools/memory-query-sandbox.ts`) emit a `logger.warn`
with `tool`, `workspaceId`, `traceId`, `outcome: "error"`, and `error: "..."`
on failure, and `outcome: "ok"` on success — that's the only record of a
per-call result.

```bash
# prod (see renkonos-deploy skill for the compose-file footgun)
(cd /opt/renkonos && docker compose -f iac/docker-compose.prod-gpu.yml \
  --env-file .env.prod logs --since 30m dashboard | grep '"traceId":"<id>"')
```

This is how a `memory_query` call that returned `outcome: "ok"` (valid JS,
ran fine) but with an empty/wrong result gets distinguished from one that
actually threw (zod validation error, sandbox interrupt, etc.) — the
message content and `--traces` output alone can look identical for both.

## Replaying a failed `memory_query` snippet

Once the logs name `memory_query` as the failing call, don't reconstruct the
turn to iterate on it. `bun cli replay-memory-query` re-runs one sandbox
snippet against real data, no chat turn involved:

```bash
bun cli inspect-chat <target> --full            # copy the exact `code` argument
bun cli replay-memory-query --workspace <id> '<code>'
```

It also takes `--file snippet.js` or the snippet on stdin, and resolves prod
vs dev exactly like this script (`--db` to override). It wires only the four
services the sandbox actually calls (`searchService`, `artifactRepo`,
`entityRepo`, `graphService`), so it's read-only and cheap — but for the same
reason it won't reproduce a failure that depends on ingestion, extraction, or
inference-catalog state.

`--full` matters here: the default ~120-char cap on tool-call arguments will
truncate the snippet mid-expression, and replaying the truncated string
produces a syntax error unrelated to the original bug.
