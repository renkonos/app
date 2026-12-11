---
name: renkonos-test
description: >
  Pick and run the correct RenkonOS test tier for a change, spin up or verify
  the deps that tier needs, and run filtered — never the ~10min unfiltered
  pathology. Use when the user says "test this", "run the tests", "verify",
  "qa", after editing a package, or before committing/PRing in the renkonos repo.
---

# renkonos-test

RenkonOS has four test tiers with different dependency needs and path-ignore
filtering. Running the wrong tier wastes time or gives false confidence; running
`bun test` unfiltered is a ~10-minute pathology. This skill maps a change to the
right tier and runs it safely.

**Run tiers through `bun cli test <tier>` (`packages/cli`).** It dispatches
to the root `test:*` script — so the `--path-ignore-patterns` are never
hand-rolled — and refuses a dep-bound tier whose dependency `doctor` reports
as down, instead of letting it fail as if the code were broken. `--filter <pkg>`
scopes to one workspace; `--json` emits a machine-readable report.

## Never do this

**Never run unfiltered `bun test <package dirs>`** — it is a ~10min pathology.
Always go through the CLI, or the root scripts it wraps (they carry the correct
`--path-ignore-patterns` and complete in seconds for unit/integration). Storage
integration tests also
**cannot run standalone/single-file** — a circular-import TDZ
(repo-kit ↔ index ↔ workspace; `Repository` ctor eagerly calls `getDb`) breaks
single-file invocation. Use the tier script.

## `mock.module` leaks across files — stub the whole namespace

Bun's `mock.module` is **process-global and outlives the file that called it**.
A partial namespace therefore breaks *other* specs: the next file to import that
module gets the stub, and any export the stub omits fails to link with

```
SyntaxError: Export named 'resetDashboardServicesCache' not found in module '…'
```

reported against a file whose diff is innocent. Stub **every** export the real
module has, not just the ones the spec uses; give the unused ones a body that
throws, so a wrong call is loud rather than silently undefined.

Which files share a process depends on the runner's sharding, so this can pass
on macOS and fail on CI — a green local run does not clear it.

### When CI says `3 tests failed:` and names none of them

The names are absent from `gh run view --log`, `--log-failed`, the raw log API,
and the check-run annotations alike. Two things get you there:

- The real error is usually inside a collapsed `##[group]` — the summary line
  omits it, so grep the raw log for `SyntaxError`/`error:` rather than reading
  the tail.
- To find *which* files, parse the per-file `(pass)` counts out of the CI log
  and diff them against a local run: a file that linked fine locally and reports
  zero in CI is the one that failed to load.

## Tiers

| Tier | Pattern | Deps | Command (wraps) |
|------|---------|------|-----------------|
| Unit | `*.spec.ts` (colocated) | none | `bun cli test unit` (`test:unit`) |
| Integration | `*.integration.test.ts` (`test/`) | **Postgres** | `bun cli test integration` (`test:integration`) |
| Smoke | `*.smoke.test.ts` (`test/`) | **Ollama** (slow) | `bun cli test smoke` (`test:smoke`) |
| E2E | `*.e2e.test.ts` (`test/`) | Postgres + graph/MCP | `bun cli test e2e` (`test:e2e`) |
| Browser | `apps/dashboard/e2e/*.spec.ts` (Playwright) | **a running dashboard** | `bun run test:browser` (no CLI wrapper) |
| Compile-time | `types.spec.ts` | none (runs in unit) | `bun cli test unit` |

Tier defaults to `unit`, so bare `bun cli test` is the routine case.

`bun run check` = lint + typecheck + `check:skills` + `themes:a11y` +
`test:unit` (the pre-commit gate, no Postgres/Ollama/Tilt) — still the thing
to run before a commit, since the CLI covers tests only. Pre-push also runs
`themes:a11y` alone. `bun cli test all` runs the four
`bun test` tiers in sequence — **not** the browser tier, which needs a server
`test:all` has no way to start.

### The browser tier is easy to miss

`apps/dashboard/e2e/` is Playwright, not `bun test`, and its files use the
`*.spec.ts` suffix that everywhere else means "unit". That collision is why
`test:unit` and `test:coverage` carry an explicit
`--path-ignore-patterns='apps/dashboard/e2e/**'`, and why root `test:e2e`
(scoped to `apps/mcp-server`) never sees it either. Run it with
`bun run test:browser`, or `just test-browser [url]`.

It has no `webServer` block — it drives whatever `PLAYWRIGHT_BASE_URL` points
at (default `http://localhost:4860`), so start the dashboard first. Against
prod after a deploy: `just prod-smoke`. A fresh local DB redirects (307) every
route to `/setup` until an account exists, which reads as a pile of assertion
failures rather than "you have no data".

### The smoke tier is not uniformly mocked

`test:smoke` mixes two kinds of file, which matters whenever you consider running
it anywhere unattended:

- `apps/mcp-server/test/server.smoke.test.ts` mocks inference — fine without
  a model.
- `apps/mcp-server/test/system.smoke.test.ts` ("RenkonOS System Smoke Test (Real
  Ollama)") constructs `RecallMCP` with **no** mocked inference and does real
  ingest+search assertions. With Ollama unreachable it logs a warning and then
  **fails** — it does not skip.

The CLI's dep gate doesn't save you here: it only checks that Ollama answers,
not that the model this file needs is loaded. So `test:smoke` cannot run on a
hosted CI runner as-is, and `test:e2e`
(`apps/mcp-server/test/graph.e2e.test.ts`) needs live `gemma4:e4b` +
`bge-m3:latest`. CI covers unit + a storage/ingestion-scoped integration subset
only. Don't propose a nightly/scheduled job over `test:smoke` without first
deciding how `system.smoke.test.ts` gets skipped or split out.

### Graph E2E semantic and performance paths

The graph E2E uses the configured GLiNER + GLiREL sidecar automatically when
`RENKONOS_EXTRACTION_SIDECAR_URL` and `_TOKEN` are set. Start the extraction
sidecar, wait for its `/ready` endpoint, and run the normal command:

```bash
bun cli test e2e
```

Set `RENKONOS_E2E_USE_EXTRACTION_SIDECAR=0` to force the LLM-backed semantic
path, which needs `gemma4:e4b` plus `bge-m3:latest`.

The sidecar needs roughly 4 GB during model load and may take several seconds
on its first request. `/health` is liveness only; `/ready` is the readiness and
warm-up probe. A host-side E2E uses `http://localhost:8086`, while a Compose
service uses `http://extraction-sidecar:80`. The sidecar fast path is not
guaranteed to reproduce every LLM relation fixture, so keep semantic and
performance results separate.

## Choosing the tier

1. **What did the change touch?**
   - Pure logic / helpers / Zod schemas / types → **unit** (`bun run check`).
   - Repositories, Drizzle queries, migrations, anything hitting the DB → **integration**.
   - Embedding / extraction / inference against a live model → **smoke**.
   - Cross-package flows, MCP transport, graph end-to-end → **e2e**.
   - Dashboard routing, layout, scroll/sidebar behaviour → **browser**.
2. **Broaden when behavior is shared.** A change to `packages/core`, `packages/storage`
   schema, or search fusion affects downstream — run the next tier up too.
3. Default for a routine edit: `bun run check`. Escalate deliberately.

## Verify deps before dep-bound tiers

`bun cli test` does this for you: `integration`/`e2e` require the
`Postgres Connection` check, `smoke` requires `Ollama API`, `all` requires
both. A failing check aborts the run with `skippedDeps: true` rather than
producing red tests that look like a code regression.

- Postgres default: `postgres://postgres:postgres@localhost:5433/postgres`.
- If down, `just stack-up` (Postgres + migrate) or `just tilt-up` for full
  stack; start Ollama for smoke. `bun cli doctor` shows what's actually failing.
- If deps can't be brought up, say so and fall back to `test unit` — do **not**
  report a dep-bound tier as passing when it never ran.

## Filtering to one package

Scope a tier to one workspace with `--filter`:

```bash
bun cli test unit --filter @renkonos/storage
```

Typecheck has no CLI wrapper — use Bun's `--filter` directly:

```bash
bun run --filter @renkonos/storage typecheck
```

Do not hand-roll `bun test <dir>` to scope — use the tier command (correct
ignore patterns) and rely on the fact that most changes only need `test unit`.

## Report honestly

State which tier ran, against which deps, and the result. If a tier was skipped
for a missing dep, say which and why. Tests failing → show the output.
