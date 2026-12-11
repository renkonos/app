# Ingestion Worker Runbook

## Purpose

The ingestion worker drains durable rows from `ingestion_jobs` and executes the
actual ingestion pipeline asynchronously. It is required for:

- dashboard web-ingestion jobs
- MCP `artifact_ingest` / `artifact_ingest_web`
- dashboard chat-agent ingestion tools

Without the worker, those callers can enqueue jobs successfully, but the jobs
will remain `queued`.

## Start

From the repo root:

```bash
bun run ingestion-worker
```

Direct app entrypoint:

```bash
bun run apps/ingestion-worker/index.ts
```

The worker loads settings via `SettingsLoader`, so configuration precedence is:

1. environment variables
2. `$RENKONOS_HOME/settings.json`
3. `~/.renkonos/settings.json`
4. schema defaults

## Required config

Minimum:

- `DATABASE_URL`

Usually also required for real ingestion:

- `RENKONOS_OLLAMA_HOST` when using Ollama-backed inference
- `RENKONOS_OPENROUTER_API_KEY` when using OpenRouter-backed inference
- `RENKONOS_INFERENCE_PROVIDER`, `RENKONOS_EMBEDDING_PROVIDER`, and
  `RENKONOS_COMPLETION_PROVIDER` when overriding the default provider split

Useful optional settings:

- `RENKONOS_LOG_LEVEL`
- `RENKONOS_HOME`

## Local dev workflow

Run these in separate shells:

```bash
bun run dashboard
```

```bash
bun run ingestion-worker
```

If you are using the local Postgres container from recent development:

```bash
docker start renkonos-db
```

Example worker startup against that DB:

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres bun run ingestion-worker
```

## What healthy looks like

On startup the worker logs:

- `ingestion.worker start`

When it claims work:

- `ingestion.worker processing job`

On success:

- `ingestion.worker job succeeded`

On bounded retry:

- `ingestion.worker rescheduled job`

On terminal failure:

- `ingestion.worker job failed`

On graceful shutdown:

- `ingestion.worker stop`

## Operational behavior

These defaults are defined in `packages/ingestion/job-worker.ts`:

- poll interval: `1500ms`
- heartbeat interval: `30000ms`
- stale-lease window: `120000ms`
- per-job timeout: `1800000ms` (30 minutes)
- stale-lease sweep interval: `30000ms`

The worker:

- claims queued rows with `FOR UPDATE SKIP LOCKED`
- heartbeats `last_heartbeat_at` while a job is running
- reschedules retryable failures with bounded backoff
- marks terminal failures when retries are exhausted
- sweeps stale `running` jobs whose worker stopped heartbeating

## Shutdown and recovery

The process listens for `SIGINT` and `SIGTERM` and stops the main loop
gracefully.

If the process dies mid-job:

- the row remains `running`
- the next worker sweep checks `last_heartbeat_at`
- stale jobs are either requeued or failed, depending on `attempts` vs
  `max_attempts`

This means you should prefer restarting the worker over manual DB mutation.

## Troubleshooting

`Jobs stay queued`

- confirm the worker process is running
- confirm `DATABASE_URL` points at the same database as the enqueuer
- check worker logs for `claim failed`

`Jobs flip between queued and running`

- check inference connectivity and provider credentials
- inspect `error_code`, `error_message`, `attempts`, and `run_after` in
  `ingestion_jobs`

`Jobs stay running forever`

- check whether the worker is still alive
- if it crashed, wait for the stale-lease sweep or restart a worker to reclaim
  the row

`Worker starts but ingests fail immediately`

- verify inference settings
- verify Postgres migrations are applied
- verify external fetch targets are reachable for web ingestion

## Verification

Queue-focused checks:

```bash
bun test packages/ingestion/job-worker.spec.ts
DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres bun test packages/storage/ingestion-job-repository.test.ts
DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres bun test packages/e2e/async-ingestion.smoke.test.ts
```

The last test is the end-to-end async smoke path:

- enqueue through the shared agent-tool layer
- worker claims and processes the job
- artifact, chunks, and embeddings are persisted
