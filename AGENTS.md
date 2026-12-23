# AGENTS.md

> **Unified context & instructions for AI agents**  
> Single source of truth for project context, architecture, and commands.

This file is the only instruction file. `CLAUDE.md` and `GEMINI.md` are symlinks
to it; Codex and Cursor read `AGENTS.md` directly. Never fork agent-specific
copies — edit here. Agent-neutral assets live in [`.agents/`](.agents)
(see §7); `.claude/skills` is a symlink to `.agents/skills`.

## 1. Project overview

**RenkonOS** is a knowledge-graph and memory system exposed as a monorepo. It provides ingestion, storage, search, and graph services, with an MCP server and a dashboard for inspection and management.

- **Architecture**: Bun monorepo with workspaces.
- **Runtime**: Bun only (no Node.js for execution).
- **Shape**: a self-hosted product with four documented extension seams — *not* a published framework. Packages stay `private: true`; external consumers use MCP. Adding an inference provider, content extractor, web search provider, or agent tool: [`docs/EXTENDING.md`](docs/EXTENDING.md). Rationale and revive triggers: [`ADR 0007`](docs/adr/0007-seams-not-framework.md).

## 2. Tech stack & versions

- **Runtime**: Bun
- **HTTP / APIs**: `Bun.serve()` (routes, WebSockets). Do not use express.
- **Database**: PostgreSQL (and/or SQLite via `bun:sqlite`). Drizzle ORM where applicable.
- **Storage / queues**: `Bun.redis` for Redis; `Bun.sql` for Postgres. Do not use `ioredis`, `pg`, or `postgres.js`.
- **Validation**: Zod
- **Error handling**: `@onrails/result` (`Result` / `ResultAsync` tagged unions), `@onrails/maybe` for expected absence, `@onrails/pattern` for exhaustive dispatch. See [`docs/RAILWAY_PATTERNS.md`](docs/RAILWAY_PATTERNS.md).
- **Frontend**: Dashboard uses Vite + TanStack Router/Start, React, Tailwind. For small or standalone UIs, HTML imports with `Bun.serve()` are acceptable (no Vite); see Bun docs.
- **Lint / format**: Biome
- **File / shell**: `Bun.file`, `Bun.$` (not `node:fs`, not execa). Built-in `WebSocket` (not `ws`).
- Bun loads `.env` automatically; do not use dotenv.

## 3. Monorepo structure

- `apps/dashboard`: Admin/exploration UI (Vite, TanStack Router, Drizzle). Visual identity: [`DESIGN.md`](DESIGN.md). Implementation patterns: [`apps/dashboard/docs/FRONTEND_PATTERNS.md`](apps/dashboard/docs/FRONTEND_PATTERNS.md) — read both before UI changes.
- `apps/mcp-server`: MCP server for RenkonOS tools.
- `apps/ingestion-worker`: Job worker draining the ingestion queue.
- `apps/web-extractor`: Isolated web/byte content extraction service.
- `packages/core`: Shared logic, Zod schemas, utilities, settings.
- `packages/graph`: Graph service and extraction.
- `packages/ingestion`: Ingestion pipeline, chunking.
- `packages/search`: Search service.
- `packages/storage`: Database schema, Drizzle, repositories (`repositories/`).
- `packages/web`: Web layer, incl. web search providers (Brave / Tavily / SearXNG).
- `packages/browser`: Headless browser sessions behind `browser_run`, over `belt webdriver` or a CDP sidecar (`puppeteer-core`).
- `packages/content-extract`: Content extractor ports/adapters (pdf, html, text).
- `packages/inference`: Inference-related logic.
- `packages/agent-tools`: Canonical shared tool registry (MCP + dashboard agent).
- `packages/mcp-client`: MCP client used by the dashboard agent.
- `packages/cli`: RenkonOS CLI.
- `plugins/renkonos`: Claude Code and Codex plugin (config, one hook, one skill). See [`docs/MCP_INTEGRATION.md`](docs/MCP_INTEGRATION.md).

Shared libs keep code at the package root (no `src/`). Exceptions that keep `src/` for tooling: `packages/ui`, `packages/cli`, and `apps/dashboard`.

## 4. Operational commands

Use `bun` for all package management and scripts.

- **Doctor**: `bun run doctor` — check environment health (Docker, Postgres, Ollama)
- **Install**: `bun install` (uses published `@onrails/*` from npm)
- **QA**: `bun run qa` — lint + per-package and root typecheck + `check:skills` + `check:server-fns` + `themes:a11y` + `test:unit` (no Postgres/Ollama). Runs every gate concurrently via `belt-fanout` (configured in `fanout.json`); add `--compact` for one-line output, `--filter <glob>` to scope to packages, `--since <ref>` for changed packages, `--bail` to stop at the first failure, `--jobs <n>` to change the concurrency cap (defaults to core count). A task that passed before with the same inputs is skipped (`cached <task>`); inputs are its command plus the git-visible files of its package, its workspace deps and the root. Gitignored files (`.env`) and tool versions not pinned in a root file are not inputs, so add `--force` to run every task after changing those. `bun run qa:sequential` is the old `&&` chain, for when `belt-fanout` is unavailable or interleaved output gets in the way.
- **Tests**: `bun run test` / `test:unit` (`*.spec.ts` only), `bun run test:integration` (DB integration, no Ollama; needs Postgres), `bun run test:smoke` (Ollama smoke; slow), `bun run test:e2e` (graph MCP E2E + eval), `bun run test:all`, `bun run test:coverage`
- **Lint**: `bun run lint` (Biome)
- **Format**: `bun run format`
- **Typecheck**: `bun run typecheck` (per-workspace `bun check`, Bun 1.5 native type checker with tsc-identical errors). `bun run typecheck:root` (plain `bun check` at the root) covers `scripts/` and root `*.ts`. The gate is named `qa` so that root `bun check` runs the type checker, not the gate.
- **MCP server**: `bun run mcp`
- **Dashboard**: `just dashboard` (host Vite) or from `apps/dashboard`, `bun run dev` / `build` / `generate`

### Docker & Development Environment

**Image builds are Dagger** (`dagger/` module) — type-safe IaC source of truth. Do not treat legacy Dockerfiles or ad-hoc `docker build` as the happy path. Wrappers: `just build-app`, `just build-sidecar <name>`, `scripts/dagger-*-build.sh`, or `bun run scripts/ensure-dev-image.ts`. App-image fingerprint covers `apps/`, `packages/`, `package.json`, `bun.lock`, `dagger/`, `.bun-version` (`scripts/lib/fingerprint.ts`). Compose is runtime-only; Dagger-built images must be prepared before starting containerized apps or sidecars. Shared script helpers live under `scripts/lib/` (barrel: `scripts/lib.ts`).


**Daily loop (dashboard / most UI work)**:

- `just dev-up` — Postgres + host Bun migration; no app image required
- `just infra-up` / `just stack-up` — compatibility aliases for `just dev-up`
- `just build-app` / `just build-app force` — rebuild on drift, or always
- `just dashboard` — host Vite (`bun run dev:dashboard`)
- `just dashboard-container` — optional Dagger-built production-bundle dashboard container
- `just stack-down` when done

**Backends / sidecars when needed** (manual image rebuild is fine):

- `just build-app` then `just stack-apps` (default: mcp-server, web-extractor, ingestion-worker)
- `just build-sidecar tts` (or extraction / resolution / stt) then `just sidecar <profile>`

**Full containerized stack (optional):** `docker-compose.yml` keeps the
dashboard behind the `container-dashboard` profile; use
`just dashboard-container` for only that container, or
`docker compose --profile container-dashboard up -d --no-build` for the full
Compose stack. Prefer the lite path above when only the dashboard matters.
Hygiene: `bun run docker:prune` (or `--all`).

On Linux (Fedora), ensure the Docker daemon is running.

Use `bun <file>`, `bun run <script>`, `bunx <pkg>` instead of `node`/`npm`/`npx`. Run tests and fix lint/type errors before committing.

## 5. Testing guidelines

**Runner:** `bun test` with `bun:test` only (`import { test, expect } from "bun:test"`).

**Suffixes by tier:**

| Tier | Pattern | Location |
|------|---------|----------|
| Unit | `*.spec.ts` | Colocated beside source |
| Integration | `*.integration.test.ts` | `test/` directory |
| Smoke | `*.smoke.test.ts` | `test/` (app or `@renkonos/e2e`) |
| E2E | `*.e2e.test.ts` | `test/` (app or `@renkonos/e2e`) |
| Compile-time | `types.spec.ts` | `test/` (optional; add when public Zod/type surface warrants `expectTypeOf`) |

**Layout:**

- **`packages/<pkg>/`** — unit specs colocated; integration/smoke/e2e/types under `packages/<pkg>/test/`.
- **`apps/<app>/`** — unit specs colocated under `src/` (TanStack Router ignores `*.spec.ts` via `routeFileIgnorePattern`); non-unit under `apps/<app>/test/`.

**Root scripts:** `test:unit` (`*.spec.ts`), `test:integration` (`*.integration.test.ts`), `test:smoke`, `test:e2e`, `test:all`, `test:coverage`.

## 6. Coding standards & architecture

- **Error handling**: Prefer `Result` / `ResultAsync` from `@onrails/result` over `try/catch` for business logic and control flow. Use [`docs/RAILWAY_PATTERNS.md`](docs/RAILWAY_PATTERNS.md) for the shared `@onrails/result` + `@onrails/maybe` + `@onrails/pattern` railway style, and `Railway.*` from `@onrails/result/railway` for ETL-shaped service workflows.
- **Type safety**:
  - Strict TypeScript; **no `any`**.
  - **No enums**: use tagged union types (e.g. `type Status = "pending" | "success"`).
  - Avoid inline struct-like object types in function signatures and collection declarations; extract them to named `type` or `interface` definitions. Enforced via Grit plugin `biome/plugins/no-inline-struct-type.grit` (warn; shadcn `components/ui` excluded).
  - Share types via `packages/core` where appropriate.
- **Style**: Prefer terse, elegant functional code: small pure helpers, immutable transformations, named predicates/selectors, and minimal ceremony. Use OOP only where it clearly fits.
- **Control flow**: Avoid IIFEs and immediate invocation of composed/curried functions; extract named helper functions or assign intermediate values instead.
- **API surface**: Use DTOs (or equivalent response types) for responses; do not expose raw database entities.
- **Security**:
  - Never commit `.env` or real secrets.
  - Secrets (DB, Redis, API keys) stay server-side.
  - When fetching external URLs, ensure SSRF protection where relevant.

## 7. Agent assets: skills & MCP

### Skills

Project skills live in [`.agents/skills/<name>/SKILL.md`](.agents/skills) —
agent-neutral so every tool can load them. Claude Code picks them up through
the `.claude/skills` symlink; agents without native skill loading should read
the `SKILL.md` file directly when its trigger matches.

| Skill | Use when |
|-------|----------|
| [`renkonos-test`](.agents/skills/renkonos-test/SKILL.md) | Picking and running the right test tier, filtered, with its deps up |
| [`renkonos-pipeline-trace`](.agents/skills/renkonos-pipeline-trace/SKILL.md) | Isolating which pipeline stage dropped a doc or query |
| [`renkonos-inspect-chat`](.agents/skills/renkonos-inspect-chat/SKILL.md) | Debugging a dashboard conversation from Postgres |

Skills cite repo paths and root scripts; `bun run check:skills` (part of
`bun run qa`) fails if any citation stops resolving. Keep them accurate when
renaming files.

### MCP

- **MCP servers**: canonical list is `.mcp.json` at the repo root.
- When adding or changing a server, edit `.mcp.json` and copy the `mcpServers` entry into any tool config that doesn't read it natively. For the `renkonos` server over stdio, use `renkonos mcp` (linked by `bun run service:install`): it reads the checkout's `.env`, so the tool config needs no `DATABASE_URL` or `RENKONOS_HOME`. `RENKONOS_HOME` is optional everywhere (default `~/.renkonos`).

## 8. Git & commit standards

- **Conventional commits**: Use conventional commit messages (e.g. `feat: add artifact search`, `fix: resolve ingestion race`).
- **Scope**: Optional but encouraged (e.g. `feat(storage): ...`, `fix(mcp): ...`).
- **Releases**: release-please keeps a release PR open on `main`. Commit types set the version and the public `CHANGELOG.md`: `feat` (minor), `fix`/`perf` (patch), `!` or `BREAKING CHANGE` (minor while below 1.0). Other types stay out of the changelog. Never edit `version` or `CHANGELOG.md` by hand. Merging the release PR starts the `renkonos/app` sync, and the release publishes there after that sync merges.
