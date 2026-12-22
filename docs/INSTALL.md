# RenkonOS installation guide

Single-page reference for running RenkonOS in production or connecting an MCP
client. For day-to-day development, see the root [README](../README.md).

## Requirements

| Component | Required | Notes |
|-----------|----------|-------|
| **PostgreSQL 17+ with pgvector** | Yes | Dev compose pins 18; dist and prod compose pin 17. Or bring your own |
| **Inference** | Yes | Ollama (default) or OpenRouter |
| **Bun** | Source installs only | Version pinned in `.bun-version` |
| **Docker Compose v2** | Recommended | Simplest production path |
| **ingestion-worker** | Yes | Queued ingest jobs stall without it |
| **belt webdriver 0.19+ and Chromium** | Optional | Only the `browser_run` tool needs them; see [Browser](#browser-browser_run) |

Optional: cross-encoder rerank sidecar, GLiNER extraction sidecar, Splink
resolution sidecar — see README Docker profiles.

## Quick start (Docker, pre-built image)

Nothing is built locally — the stack pulls a pre-built image from GHCR. Clone
the repo, or download the two files the stack needs from the latest release:

```bash
base=https://github.com/renkonos/app/releases/latest/download
curl -fLO "$base/docker-compose.dist.yml"
# GitHub drops the leading dot from release files.
curl -fL -o .env.docker.example "$base/env.docker.example"
```

Then start the stack:

<!-- x-release-please-start-version -->

```bash
cp .env.docker.example .env
# Replace every change-me value (openssl rand -hex 32), then set inference.

export RENKONOS_IMAGE=ghcr.io/renkonos/app:0.4.0   # pin a release
docker compose -f docker-compose.dist.yml up -d
```

<!-- x-release-please-end -->

The image name follows the GitHub repository. The release workflow publishes
`<version>`, `<major>.<minor>` and a moving `latest` for each release; there is
no image for untagged commits. From 0.4.0 on, each tag covers `linux/amd64` and
`linux/arm64`.

The dashboard and MCP ports bind to `127.0.0.1`. The first account to sign up
on the dashboard becomes the master admin, so sign up before you expose it. To
reach the stack from other machines, put a TLS reverse proxy in front.

Compose passes a variable from `.env` to the containers only when
`docker-compose.dist.yml` lists it. To add another `RENKONOS_*` setting, add it
to the `x-renkonos-env` block too.
Migrations run automatically — the `migrate` service completes before the app
services start, so no manual migration step is needed.

Services:

| Service | URL | Purpose |
|---------|-----|---------|
| dashboard | http://localhost:4860 | Admin UI + agent chat |
| mcp-server (SSE) | http://localhost:4861/mcp | HTTP MCP transport |
| web-extractor | http://localhost:4862 | Isolated web parsing |
| ingestion-worker | (no port) | **Required** — processes ingest queue |
| postgres | localhost:5433 | pgvector database |

### Health checks

```bash
# Database migrated and reachable
docker compose -f docker-compose.dist.yml ps

# MCP health: 200 with your key, 401 with a wrong one
curl -s -o /dev/null -w '%{http_code}\n' -H "X-API-Key: $RENKONOS_API_KEY" \
  http://localhost:4861/

# Dashboard: 200 after a redirect to setup or sign-in
curl -sL -o /dev/null -w '%{http_code}\n' http://localhost:4860/
```

### Inference options

**Host Ollama (default)** — containers reach the host via
`host.docker.internal:11434`. Pull the embedding and completion models before
ingesting:

```bash
ollama pull bge-m3:latest
ollama pull gemma4:12b
```

Avoid `gemma4:e4b` for chat: it cannot emit tool calls (see
[AGENT_MODELS.md](./AGENT_MODELS.md)). On Linux, Ollama listens on
`127.0.0.1` only, so containers cannot reach it. Set `OLLAMA_HOST=0.0.0.0` for
the Ollama service (`sudo systemctl edit ollama`) and restart it.

**Container Ollama** — point apps at the compose profile, start it, then pull
the models inside the container:

```bash
# set RENKONOS_OLLAMA_HOST=http://ollama:11434 in .env first
docker compose -f docker-compose.dist.yml --profile ollama up -d
docker compose -f docker-compose.dist.yml exec ollama ollama pull bge-m3:latest
docker compose -f docker-compose.dist.yml exec ollama ollama pull gemma4:12b
```

**OpenRouter** — set in `.env`:

```bash
RENKONOS_INFERENCE_PROVIDER=openrouter
RENKONOS_OPENROUTER_API_KEY=sk-or-...
```

**Claude CLI** — chat, completion and extraction through an installed, logged-in
Claude Code CLI (`claude -p`, with its built-in tools and user settings turned off).
Source installs only: the Docker image has no `claude` binary.
The CLI cannot embed, so keep a separate embedding provider (settings fail to
load if embeddings would resolve to `claude-cli`):

```bash
RENKONOS_COMPLETION_PROVIDER=claude-cli
RENKONOS_EMBEDDING_PROVIDER=ollama
```

Optional in `settings.json`: `inference.claudeCli.binaryPath` (default `claude`
on PATH) and `inference.claudeCli.completionModel` (default: the CLI's own).
The dashboard chat agent runs on `claude-cli` too, with some limits: see
[`AGENT_MODELS.md`](AGENT_MODELS.md#claude-on-your-subscription).

The CLI inherits the service environment (shell for `just dashboard`; `.env`
plus `PATH` for the `launchd` services), minus `ANTHROPIC_API_KEY`:

- **Auth and billing**: two modes, chosen by `inference.claudeCli.apiKey`
  (dashboard: Settings → Providers → Claude CLI → API Key).
  - **Unset (default)**: calls use the CLI's logged-in account (your
    subscription). Any `ANTHROPIC_API_KEY` in the environment is removed for
    the CLI, so a stray key cannot move billing to the API. Use this mode for
    personal use on your own machine.
  - **Set (BYOK)**: the CLI runs with `--bare` and that key, and calls are
    billed to the API. `--bare` never reads the OAuth login or the keychain,
    and skips hooks and CLAUDE.md discovery. Use this mode for a shared or
    team deployment.
- **Proxy (e.g. headroom)**: set `ANTHROPIC_BASE_URL` in `.env`, e.g.
  `ANTHROPIC_BASE_URL=http://127.0.0.1:8787`. The host dashboard and the
  `launchd` services then both route through the proxy. If the proxy is down,
  every `claude-cli` completion fails. Use a proxy mode that does not rewrite
  prompts (headroom `cache`), so extraction input stays unchanged.

Run `renkonos doctor` (or `bun run doctor` in the checkout) to verify Postgres,
inference (Ollama models, or the OpenRouter key and its credit), and services.

## Quick start (Docker, build from source)

For contributors or when patching the image locally. Images are built by
Dagger; Compose only runs them:

```bash
cp .env.docker.example .env
just prod-build
just prod-build-sidecars   # initial setup or after sidecar changes
docker compose -f iac/docker-compose.prod.yml up -d --no-build
```

## Quick start (native / from source)

Requires Bun, Docker, and [just](https://just.systems).

```bash
git clone https://github.com/renkonos/app.git renkonos
cd renkonos
bun install
just init                     # setup wizard
renkonos doctor               # from any directory
```

The wizard asks for inference (OpenRouter, Ollama, or both), writes `.env` and
`~/.renkonos/settings.json`, starts Postgres in Docker, and migrates it. Then it
either installs the dashboard, ingestion worker, and HTTP MCP server as
background services and links the `renkonos` CLI (see
[macOS](#macos-background-services-launchd) and
[Linux](#linux-background-services-systemd---user)), or leaves you in manual dev
mode. You can run it again at any time: it keeps your `.env` values as defaults.

For scripts, CI, or agents, `--yes` skips the prompts and takes answers from
flags, env, and defaults. The OpenRouter key is read from env only, so it stays
out of your shell history. `--yes` always sets up plain http, because local
HTTPS needs sudo prompts. `renkonos init --help` lists the flags.

```bash
export RENKONOS_OPENROUTER_API_KEY=sk-or-...
just init --yes --inference openrouter   # --run dev skips the background services
```

In manual dev mode, run each app in its own terminal. All of them are required
for full functionality:

```bash
bun run dashboard             # :4860
bun run ingestion-worker      # processes queued jobs
bun run mcp                   # stdio MCP (or TRANSPORT=sse for :4861)
```

### Browser (`browser_run`)

On a native install, `browser_run` drives a headless Chromium through
[belt webdriver](https://github.com/alanrsoares/belt). Each session is one
belt process with its own browser, and nothing runs while no session is open.
`chrome-headless-shell` uses the least memory, about 240 MiB idle:

```bash
curl -fsSL https://raw.githubusercontent.com/alanrsoares/belt/main/install.sh | sh -s -- belt webdriver
bunx @puppeteer/browsers install chrome-headless-shell@stable --path ~/.renkonos/browsers
# Set the binary path that the install printed:
echo "RENKONOS_BROWSER_EXECUTABLE=<path>" >> .env
bun run doctor                # "Browser (belt)" launches it once
```

Without `RENKONOS_BROWSER_EXECUTABLE`, belt uses a Chromium or Chrome that it
finds on the machine. Set `RENKONOS_BROWSER_CDP_ENDPOINT` to use the
`browser` compose sidecar instead.

### macOS background services (`launchd`)

On macOS, when Postgres runs in Docker (`just dev-up`) and Bun runs natively on
the host, you can install the built dashboard, ingestion worker, and HTTP MCP
server as persistent user `LaunchAgents` (`~/Library/LaunchAgents/local.renkonos.*`,
logs in `~/.renkonos/logs/`). The services mode of `just init` does this for
you. To do it by hand:

```bash
just dev-up                   # Postgres + migrations
bun run service:install       # build dashboard, bootstrap LaunchAgents, link the CLI
```

The install also links a global `renkonos` command (`~/.bun/bin/renkonos`,
pointing at this checkout; `~/.bun/bin` must be on `PATH`). From then on, run
the stack from any directory:

```bash
renkonos install status           # inspect running PIDs/state
renkonos update                   # git pull --ff-only, then deploy what changed
renkonos update --check           # print the plan only
renkonos update --no-pull         # deploy the checkout as it is
renkonos install restart [svc]    # kickstart dashboard|worker|mcp (default: all)
renkonos install stop|start [svc] # unload / reload, keep the install
renkonos install apply            # rebuild and reinstall (same as service:install)
renkonos install remove           # stop and remove LaunchAgents
renkonos uninstall [--purge]      # remove services, CLI link, Caddy sites; --purge deletes data
renkonos db upgrade               # Postgres major upgrade (see below)
renkonos dashboard [--print]      # open the dashboard (Caddy host if init set one)
renkonos doctor                   # environment health
```

The CLI always runs from the checkout root with the checkout's `.env`; a `.env`
in your current directory is ignored. Relative path arguments (for example
`renkonos backup ./dir`) therefore resolve against the checkout. Inside the
checkout, `bun run service:<verb>` and `bun run cli <command>` still work.

Pass `--no-build` (`renkonos install apply --no-build`) to rewrite and reload
agents without rebuilding the dashboard bundle. The worker and MCP server run
source directly, so code changes there need `renkonos install restart`. The dashboard
watches its own build: after any `bun run build`, it exits once the new
`dist/` settles (~4s) and launchd relaunches it on the new bundle.

`renkonos update` is the everyday command: it fast-forwards the checkout and
runs `service:sync`. Use `--no-pull` when the checkout is already where you
want it. It records the
deployed commit in `~/.renkonos/state/deployed-ref` and asks
`belt-fanout affected` which workspace packages changed since then (dependents
included, uncommitted edits too), then does only what that implies: `bun
install` for a `bun.lock` change, migrations for a `packages/storage/drizzle`
change, a dashboard build if the dashboard is affected, and a restart of each
affected service. `--dry-run` prints the plan. With no recorded commit, or
without `belt-fanout`, it falls back to deploying everything. A change to a
root config file (`package.json`, `bun.lock`, `tsconfig.json`, …) counts as
touching every package. After the restarts, sync waits up to 30s for each
service to answer (the dashboard and MCP over HTTP, the worker through
launchd) and fails naming the ones that did not.

#### Uninstall

`renkonos uninstall` reverses `just init`. It removes the background services,
the renkonos sites that `init` wrote to the Caddyfile, and the `renkonos` link.
It keeps your data: the Postgres volume and `~/.renkonos`. To delete those too,
run `renkonos uninstall --purge`, which asks for confirmation first (`--yes`
skips the prompt). The command does not edit `/etc/hosts`, because that needs
sudo; it prints the entries to remove. Delete the checkout to finish.

#### Postgres major upgrades

The package diff `sync` plans from does not see a Postgres image bump in
`docker-compose.yml`. A new major also mounts a new volume, so a plain
`docker compose up` would open an empty database and leave your data on the old
volume. To prevent that, `sync`, `just dev-up` and `bun run doctor` (check
"Postgres Image") compare the running container and the volumes with compose.
They refuse to continue until you run:

```bash
renkonos db upgrade   # or, in the checkout: just db-upgrade
```

It stops the LaunchAgents and dumps the old database to
`~/.renkonos/backups/pg-<time>.dump`. If the old container is gone, for example
after `just stack-down`, it boots the old major on the old volume to take the
dump. It then starts the new image, restores, migrates and starts the services
again. The old volume is not touched. After you check the data, remove it with
the `docker volume rm` command that the upgrade prints; until then, doctor shows
a warning. Make sure `RENKONOS_AUTH_SECRET` and
`RENKONOS_API_KEY` are set in `.env` before starting in production mode.

For portless local HTTPS (e.g. `https://renkonos.lan` → `127.0.0.1:4860`,
`https://mcp.renkonos.lan` → `127.0.0.1:4861`), put Caddy in front with
`tls internal` and trust Caddy's local root CA in macOS Keychain.

### Linux background services (`systemd --user`)

On a Linux machine without `.env.prod`, `bun run service:install` (or the
services mode of `renkonos init`) works like the macOS install: the dashboard,
ingestion worker and HTTP MCP server run as `systemd --user` units bound to
`127.0.0.1`, read the checkout's `.env`, and the install links the `renkonos`
CLI. Run `loginctl enable-linger $USER` so they start at boot. Logs:
`journalctl --user -u renkonos-<name>`.

### Linux prod host: native Bun services (`systemd --user`)

On a Linux prod host the four app services (dashboard, mcp-server,
web-extractor, ingestion-worker) can run straight on Bun instead of in the
`renkonos-app:prod` container. Postgres, the sidecars, searxng and the browser
stay in compose. There is no image build, so a deploy is
`bun install` + dashboard build + migrate + unit restart.

Opt in per host by pinning, in `.env.prod`:

```bash
RENKONOS_RUNTIME=native
```

`scripts/prod-deploy.sh` then branches on it (`deploy`, `up`, `down`, `logs`,
`status`, and `serve` for `renkonos.service`). Under the hood
`scripts/service.ts` (Linux branch) writes, per service,
`~/.config/systemd/user/renkonos-<name>.service` and a mode-600
`~/.config/renkonos/<name>.env`: `.env.prod` with compose-network hostnames
rewritten to the loopback ports compose publishes (`scripts/lib/native-env.ts`).
Resource ceilings mirror the compose `deploy.resources.limits`.

```bash
bun run scripts/service.ts install [--no-build] [svc...]
bun run scripts/service.ts restart [svc...]
bun run scripts/service.ts deploy      # dashboard build + restart
bun run scripts/service.ts migrate     # DB migration with the native env
bun run scripts/service.ts status
bun run scripts/service.ts uninstall
journalctl --user -u renkonos-dashboard -f
```

Requirements: `loginctl enable-linger $USER` (so units start at boot without a
login), and `RENKONOS_HOME` moves from the `renkonos-home` docker volume to
`~/.local/share/renkonos` — copy the volume's contents there once before the
first cutover. Run `docker compose down` for the four app containers first: the
units bind the same ports.

## MCP client setup

### SSE (Docker stack running)

See [MCP_INTEGRATION.md](./MCP_INTEGRATION.md). Point your client at
`http://localhost:4861/mcp` with the header `X-API-Key: $RENKONOS_API_KEY`.

### stdio (release binary)

1. Download `renkonos-binaries-linux-x64.tar.gz` from [GitHub Releases](https://github.com/renkonos/app/releases).
2. Extract and set `RENKONOS_MCP_BIN` to the `renkonos-mcp-server` path.
3. Configure your MCP client:

```json
{
  "mcpServers": {
    "renkonos": {
      "command": "/path/to/renkonos/scripts/mcp-stdio-wrapper.sh",
      "env": {
        "DATABASE_URL": "postgresql://postgres:postgres@localhost:5433/postgres",
        "RENKONOS_OLLAMA_HOST": "http://127.0.0.1:11434",
        "RENKONOS_MCP_BIN": "/path/to/renkonos-mcp-server"
      }
    }
  }
}
```

**Important:** start `renkonos-ingestion-worker` (binary or `bun run
ingestion-worker`) alongside the MCP server. Ingest tools enqueue jobs; the
worker executes them.

### stdio (source checkout)

With the CLI linked (`bun run service:install`), the server reads the
checkout's `.env`, so no `env` block is needed:

```json
{
  "command": "/Users/<you>/.bun/bin/renkonos",
  "args": ["mcp"]
}
```

Without the link:

```json
{
  "command": "bun",
  "args": ["run", "--cwd", "/absolute/path/to/renkonos", "mcp"],
  "env": { "DATABASE_URL": "..." }
}
```

## Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Always | Postgres connection string |
| `RENKONOS_OLLAMA_HOST` | Ollama | Base URL (default `http://127.0.0.1:11434`) |
| `RENKONOS_OPENROUTER_API_KEY` | OpenRouter | API key when provider is openrouter |
| `RENKONOS_API_KEY` | MCP SSE/HTTP | Sent as the `X-API-Key` header; or `RENKONOS_ALLOW_UNAUTH=1` locally |
| `RENKONOS_WEB_EXTRACTOR_URL` | Docker | Sidecar URL (set automatically in compose) |
| `WEB_EXTRACTOR_TOKEN` | Docker | Shared secret for web-extractor |
| `RENKONOS_BROWSER_BACKEND` | Optional | `belt` or `cdp`; unset → `cdp` when `RENKONOS_BROWSER_CDP_ENDPOINT` is set, else `belt` |
| `RENKONOS_BROWSER_BELT_PATH` | Optional | belt webdriver executable (default `belt-webdriver`) |
| `RENKONOS_BROWSER_EXECUTABLE` | Optional | Chromium binary for belt (`--browser`) |
| `RENKONOS_HOME` | Optional | Settings dir (default `~/.renkonos`) |
| `RENKONOS_LOG_LEVEL` | Optional | `debug` / `info` / `warn` / `error` |

Settings file precedence: env vars → `$RENKONOS_HOME/settings.json` →
`~/.renkonos/settings.json` → schema defaults.

## Security notes

- Change default tokens (`local-dev-token`) before exposing ports beyond localhost.
- Uploaded and web-fetched content is parsed in isolated subprocesses with time
  limits; set `RENKONOS_ISOLATED_MEMORY_MB` on Linux (systemd) or use Docker
  cgroup limits for memory enforcement. Untrusted content is labelled with
  `sourceTrust` at retrieval.
- The dashboard agent blocks mutating tools in the same turn after retrieval
  (`agent.blockMutationsAfterRetrieval`, default `true`).
- Do not ingest untrusted content on shared deployments until reviewing
  [KNOWN_GAPS.md](../KNOWN_GAPS.md) ingestion safety status.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| Ingest jobs stuck `pending` | Worker not running | Start `ingestion-worker` |
| MCP tools return errors | Missing `DATABASE_URL` or migrations | Run migrate, check env |
| Empty search results | Embeddings not generated | Check Ollama / OpenRouter; re-embed |
| `bge-m3:latest` not found | Model not pulled | `ollama pull bge-m3:latest` |
| Compose can't reach Ollama | Wrong host | Use `host.docker.internal` or `--profile ollama` |

## Further reading

- [README](../README.md) — development workflow, Tilt, optional profiles
- [MCP_INTEGRATION.md](./MCP_INTEGRATION.md) — client-specific configs
- [INGESTION_WORKER.md](./INGESTION_WORKER.md) — worker runbook
- [BINARY_DISTRIBUTABLES.md](./BINARY_DISTRIBUTABLES.md) — compile flags and caveats
