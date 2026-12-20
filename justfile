# RenkonOS monorepo shortcuts. Run `just` to list recipes.
# Thin wrappers over the package.json scripts + sidecar tooling — the scripts
# stay the source of truth; this is just less typing.

_default:
    @just --list

# Install workspace dependencies (frozen lockfile).
install:
    bun install --frozen-lockfile

# Lint + typecheck + unit tests (the pre-commit gate).
qa:
    bun run qa

# Ruff + strict mypy across every Python sidecar.
check-sidecars:
    ./scripts/check-sidecars.sh

# Biome lint.
lint:
    bun run lint

# Biome format (write).
fmt:
    bun run format

# Per-workspace bun check.
typecheck:
    bun run typecheck

# Unit tests only (no Postgres/Ollama).
test:
    bun run test:unit

# Playwright browser smoke against an already-running dashboard (default: local dev).
test-browser url="http://localhost:4860":
    PLAYWRIGHT_BASE_URL={{url}} bun run test:browser

# Setup wizard (OpenRouter/Ollama, Postgres, local HTTPS/PWA, services). --yes: no prompts.
init *ARGS:
    bun run cli init {{ARGS}}

# Environment diagnostics: Bun/Docker/.env/Postgres/Ollama/fallback metrics.
doctor:
    bun run cli doctor

# Run a HotPotQA eval suite (default: hotpot).
eval suite="hotpot" *args:
    bun run cli eval {{suite}} {{args}}

# Trace a document/query through the pipeline, or a chat conversation's turns
# stage-by-stage, e.g. `just trace --conversation <id>`.
trace *args:
    bun run cli trace {{args}}

# Regenerate the dashboard's TanStack route tree.
gen:
    bun run --filter @renkonos/dashboard generate

# Production build of the dashboard (catches client-bundle server leaks).
build-dashboard:
    bun run --filter @renkonos/dashboard build

# MCP server (host process; needs DATABASE_URL pointing at local Postgres).
mcp:
    bun run mcp

# --- Local stack (Dagger = image SoT; compose = runtime; Tilt optional) ---
# Daily loop for dashboard work: `just dev-up` once, then `just dashboard`.
# Build container images only when running a containerized app or Dagger-built
# sidecar.

# Ensure shared Bun image is present. Default: no rebuild on fingerprint drift.
# Pass `rebuild` or `force` to `_ensure-app-image` when needed.
_ensure-app-image mode="":
    #!/usr/bin/env bash
    set -euo pipefail
    case "{{mode}}" in
      rebuild|--rebuild-if-stale|-r)
        bun run scripts/ensure-dev-image.ts --rebuild-if-stale
        ;;
      force|--force|-f)
        bun run scripts/ensure-dev-image.ts --force
        ;;
      "")
        bun run scripts/ensure-dev-image.ts
        ;;
      *)
        echo "unknown ensure mode: {{mode}} (want rebuild|force)" >&2
        exit 1
        ;;
    esac

# Warn + optional prune when dangling / tilt-tag images pile up.
_check-stale-images:
    bun run scripts/docker-stale-check.ts

# Build shared Bun image via Dagger → renkonos-app:latest.
# Default rebuilds when fingerprint drifted; `just build-app force` always rebuilds.
build-app force="":
    #!/usr/bin/env bash
    set -euo pipefail
    mode="{{force}}"
    just _ensure-app-image "${mode:-rebuild}"

# Build one sidecar via Dagger. Name: extraction | resolution | tts | stt.
build-sidecar name:
    #!/usr/bin/env bash
    set -euo pipefail
    enum="$(printf '%s' '{{name}}' | tr '[:lower:]' '[:upper:]')"
    case "$enum" in
      EXTRACTION|RESOLUTION|TTS|STT) ;;
      *)
        echo "unknown sidecar: {{name}} (want extraction|resolution|tts|stt)" >&2
        exit 1
        ;;
    esac
    ./scripts/dagger-sidecar-build.sh "$enum"

# Refuses when compose moved Postgres to a new major (run `just db-upgrade`).
# Required host-Vite dev stack: Postgres + host Bun migration; no app image.
dev-up:
    bun run scripts/pg-upgrade.ts guard
    docker compose up -d --wait --quiet-pull postgres
    bun run packages/storage/scripts/migrate.ts

# Stops the macOS services, dumps to ~/.renkonos/backups, restores, migrates,
# restarts. The old volume stays for rollback. No-op when already current.
# Move dev data to the Postgres major compose now pins (e.g. pg17 -> pg18).
db-upgrade:
    bun run scripts/pg-upgrade.ts upgrade

# Explicit aliases for the lightweight local infrastructure loop.
infra-up: dev-up
stack-up: dev-up

# Light Docker hygiene (dangling images + build cache). Use --all for deep clean.
docker-prune *args:
    bun run docker:prune -- {{args}}

# Stop compose services (keeps volumes).
stack-down:
    docker compose down

# Host Vite dashboard on :4860-ish (stops containerized dashboard if running).
dashboard:
    bun run dev:dashboard

# Start the Dagger-built production-bundle dashboard container explicitly.
dashboard-container:
    just _ensure-app-image
    docker compose --profile container-dashboard up -d --no-build dashboard

# Rebuild the app image when needed and recreate only the dashboard container.
dashboard-restart:
    just build-app
    docker compose --profile container-dashboard up -d --no-build --no-deps --force-recreate dashboard

# Marketing site (Astro SSG) — http://localhost:4870
www:
    bun run dev:www

# Start backend containers. Dagger owns the image; Compose is runtime-only.
# e.g. `just stack-apps` or `just stack-apps mcp-server web-extractor`
# Rebuild first when needed: `just build-app`.
stack-apps *services="mcp-server web-extractor ingestion-worker":
    just _ensure-app-image
    docker compose up -d --no-build {{services}}

# Bring up one optional sidecar without starting the rest of the stack.
# Dagger-built sidecars need `just build-sidecar <name>` first.
sidecar profile:
    #!/usr/bin/env bash
    set -euo pipefail
    case "{{profile}}" in
      extraction) service=extraction-sidecar ;;
      resolution) service=resolution-sidecar ;;
      tts) service=tts-sidecar ;;
      stt) service=stt-sidecar ;;
      searxng|reranker|ollama|browser) service="{{profile}}" ;;
      *)
        echo "unknown sidecar profile: {{profile}}" >&2
        echo "want extraction|resolution|tts|stt|searxng|reranker|ollama|browser" >&2
        exit 1
        ;;
    esac
    docker compose --profile "{{profile}}" up -d --no-build "$service"

# Stop one optional sidecar without touching the rest of the stack.
sidecar-stop profile:
    #!/usr/bin/env bash
    set -euo pipefail
    case "{{profile}}" in
      extraction) service=extraction-sidecar ;;
      resolution) service=resolution-sidecar ;;
      tts) service=tts-sidecar ;;
      stt) service=stt-sidecar ;;
      searxng|reranker|ollama|browser) service="{{profile}}" ;;
      *)
        echo "unknown sidecar profile: {{profile}}" >&2
        echo "want extraction|resolution|tts|stt|searxng|reranker|ollama|browser" >&2
        exit 1
        ;;
    esac
    docker compose --profile "{{profile}}" stop "$service"

# Bring up both voice sidecars (TTS + STT) for the chat voice features.
voice:
    docker compose --profile tts --profile stt up -d --no-build tts-sidecar stt-sidecar

# One-shot container resource usage (CPU + memory). See who's eating the VM.
stats:
    docker stats --no-stream

# Free RAM via compose stop (lite path). e.g. `just stop-svc extraction-sidecar`.
stop-svc +services:
    docker compose stop {{services}}

# Free RAM: disable Tilt resources w/o editing .env (`just pause extraction-sidecar` ~= 5 GiB back).
pause +resources:
    tilt disable {{resources}}

# Re-enable resources paused with `just pause`, e.g. `just resume extraction-sidecar`.
resume +resources:
    tilt enable {{resources}}

# Full multi-service control plane (live_update into containers). Optional —
# prefer `just dev-up` + `just dashboard` for UI work.
tilt-up:
    tilt up

tilt-down:
    tilt down

# --- Production (scripts/prod-deploy.sh wrappers) ---
# Override per-invocation: `PROD_COMPOSE_FILE=iac/docker-compose.prod.yml just prod-status`.
prod_compose := env_var_or_default("PROD_COMPOSE_FILE", "iac/docker-compose.prod-gpu.yml")
prod_host := env_var_or_default("RENKONOS_PROD_HOST", "renkonos.local")

# Build renkonos-app:prod image.
prod-build:
    PROD_COMPOSE_FILE={{prod_compose}} ./scripts/prod-deploy.sh build

# Build all RenkonOS-owned production sidecar images via Dagger; app deploys
# leave running sidecars untouched.
prod-build-sidecars:
    PROD_COMPOSE_FILE={{prod_compose}} ./scripts/prod-deploy.sh build-sidecars

# Build + migrate + recreate app services (default: all, or pass names e.g. `just prod-deploy dashboard`) + health-check.
prod-deploy *services:
    PROD_COMPOSE_FILE={{prod_compose}} ./scripts/prod-deploy.sh deploy {{services}}

# Local push-button deploy to the dedicated production host. Runs the full
# local check first, then pulls origin/main and deploys through the host CLI.
prod-deploy-remote *services:
    bun run qa
    RENKONOS_PROD_HOST={{prod_host}} ./scripts/prod.sh deploy {{services}}

# Redeploy just the dashboard — the common case when fixing a UI bug.
prod-deploy-dashboard:
    PROD_COMPOSE_FILE={{prod_compose}} ./scripts/prod-deploy.sh deploy dashboard

# Start the full production stack.
prod-up:
    PROD_COMPOSE_FILE={{prod_compose}} ./scripts/prod-deploy.sh up

# Stop the production stack.
prod-down:
    PROD_COMPOSE_FILE={{prod_compose}} ./scripts/prod-deploy.sh down

# Browser smoke against the deployed dashboard — run right after `just prod-deploy`.
prod-smoke url="https://renkonos.local":
    just test-browser {{url}}

# Tail prod logs, optionally scoped to one service: `just prod-logs dashboard`.
prod-logs svc="":
    PROD_COMPOSE_FILE={{prod_compose}} ./scripts/prod-deploy.sh logs {{svc}}

# Build & push to REGISTRY, e.g. `REGISTRY=ghcr.io/me just prod-push v1.2.3`.
prod-push tag="latest":
    PROD_COMPOSE_FILE={{prod_compose}} ./scripts/prod-deploy.sh push {{tag}}

# pg_dump the prod database into dir (default ./backups).
prod-backup dir="./backups":
    PROD_COMPOSE_FILE={{prod_compose}} ./scripts/prod-deploy.sh backup {{dir}}

# Restore-drill a dump (default: newest in ./backups) into a throwaway container.
prod-restore-check file="./backups":
    PROD_COMPOSE_FILE={{prod_compose}} ./scripts/prod-deploy.sh restore-check {{file}}

# Reclaim disk: prune dangling images older than a week (override via RENKONOS_PRUNE_UNTIL_HOURS).
prod-prune:
    PROD_COMPOSE_FILE={{prod_compose}} ./scripts/prod-deploy.sh prune

# docker compose ps for the prod stack.
prod-status:
    PROD_COMPOSE_FILE={{prod_compose}} ./scripts/prod-deploy.sh status

# --- Self-hosted CI runner (scripts/runner.sh wrappers) ---
# Not part of the stack; see docs/SELF_HOSTED_RUNNER.md. register/unregister are
# deliberately absent — they take a single-use token and belong in a shell.

# Build the runner image (arch: x64 or arm64).
runner-build arch="x64":
    ./scripts/runner.sh build {{arch}}

# Container state, registration, and work-tree size.
runner-status:
    ./scripts/runner.sh status
