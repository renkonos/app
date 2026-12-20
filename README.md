# RenkonOS

**A self-hosted context graph and memory runtime for AI agents.**

RenkonOS gives AI agents durable, inspectable memory over your documents, repositories, and web sources — running locally on PostgreSQL + pgvector with local or remote models, exposed over [MCP](docs/MCP_INTEGRATION.md) and a built-in dashboard.

- **Local-first & private** — your data stays in your own Postgres instance; run fully local with Ollama or bring OpenRouter / other providers.
- **Beyond flat RAG** — extracts entities, temporal relations, and stance-aware observations with evidence links back to source chunks ([ADR 0006](docs/adr/0006-canonical-memory-engine.md)).
- **Hybrid retrieval** — fuses lexical BM25, pgvector cosine search, and 2-hop graph expansion via RRF, with optional cross-encoder reranking.
- **MCP-native** — connect Claude Code, Cursor, Codex, or any MCP client over Streamable HTTP or stdio.
- **Inspectable proof surface** — built-in dashboard for chat, artifact management, graph exploration, and per-query retrieval traces.

---

## Quick start (Docker)

Run the full stack from the pre-built image (Postgres 17 + pgvector, automatic migrations, dashboard, MCP server, web extractor, and ingestion worker):

```bash
cp .env.docker.example .env
# Set RENKONOS_API_KEY, WEB_EXTRACTOR_TOKEN, and your inference config (Ollama by default)

docker compose -f docker-compose.dist.yml up -d
```

Pull an embedding model if using local Ollama:

```bash
ollama pull bge-m3:latest
```

| Service | Address | Purpose |
|---|---|---|
| Dashboard | `http://localhost:4860` | Chat, graph explorer, artifacts, settings |
| MCP server | `http://localhost:4861/mcp` | Streamable HTTP / SSE MCP endpoint |
| Web extractor | `http://localhost:4862` | Isolated web & document extraction |
| Ingestion worker | *(background)* | Drains the durable `ingestion_jobs` queue |
| PostgreSQL | `localhost:5433` | pgvector storage |

## Quick start (from source)

Runs the apps natively on Bun as background services (macOS LaunchAgents or Linux `systemd --user`), with Postgres in Docker. Requires Bun, Docker, and [just](https://just.systems).

```bash
bun install
just init          # wizard: inference, .env, Postgres, services; links the renkonos CLI
renkonos doctor    # works from any directory
```

### Connect an MCP client

Point your MCP client at `http://localhost:4861/mcp` with your `RENKONOS_API_KEY`:

```json
{
  "mcpServers": {
    "renkonos": {
      "url": "http://localhost:4861/mcp",
      "headers": {
        "X-API-Key": "YOUR_RENKONOS_API_KEY"
      }
    }
  }
}
```

Then try the core loop:
1. **Ingest** a URL, file, or git repo (via the dashboard or MCP `ingest_*` tools).
2. **Search** with `artifact_search` or `memory_search` to retrieve grounded chunks plus expanded graph context.
3. **Inspect** the entities, temporal relations, and source evidence in the dashboard.

See **[docs/INSTALL.md](docs/INSTALL.md)** for full setup, health checks, and standalone binaries, and **[docs/MCP_INTEGRATION.md](docs/MCP_INTEGRATION.md)** for stdio/HTTP transport and client configs.

---

## Start here

- **Connect an AI coding or chat agent** → [docs/MCP_INTEGRATION.md](docs/MCP_INTEGRATION.md)
- **Self-host in production** → [docs/INSTALL.md](docs/INSTALL.md) & [docs/PROD_DEPLOYMENT.md](docs/PROD_DEPLOYMENT.md)
- **Add a provider, extractor, web search backend, or agent tool** → [docs/EXTENDING.md](docs/EXTENDING.md)
- **Architecture & design decisions** → [docs/PRODUCT_OUTLINE.md](docs/PRODUCT_OUTLINE.md), [docs/adr/0007-seams-not-framework.md](docs/adr/0007-seams-not-framework.md)

---

## Local development

RenkonOS is a [Bun](https://bun.sh) monorepo. Internal `@renkonos/*` packages are private; external integrations go through MCP ([ADR 0007](docs/adr/0007-seams-not-framework.md)).

```bash
bun install
just init        # pick "Manual dev mode" to skip the background services
bun run doctor   # verify environment (Docker, Postgres, inference)
```

### Daily loop (Postgres in Docker + host Vite dashboard)

```bash
just dev-up      # start Postgres + run migrations
just dashboard   # start dashboard dev server on http://localhost:4860
```

In a second terminal, run the ingestion worker when testing queued ingestion:

```bash
bun run ingestion-worker
```

### Full containerized stack (Tilt or Compose)

```bash
cp .env.docker.example .env
tilt up          # live-syncing Bun backends + Tilt UI at http://localhost:10350
tilt down
```

Or with plain Docker Compose after building the Dagger app image:

```bash
just build-app
docker compose --profile container-dashboard up -d --no-build
```

### Optional profiles

- **Containerized Ollama**: `docker compose --profile ollama up` (set `RENKONOS_OLLAMA_HOST=http://ollama:11434`)
- **Cross-encoder reranker** (TEI `bge-reranker-base`):
  ```bash
  RENKONOS_RERANKER_URL=http://reranker:80 \
  RENKONOS_RERANKER_TOKEN=local-dev-token \
  docker compose --profile reranker up
  ```
  Falls back cleanly to base hybrid ranking when unset or unreachable.

### Key environment variables

Bun loads `.env` automatically; settings can also live in `$RENKONOS_HOME/settings.json` or `~/.renkonos/settings.json`.

- `DATABASE_URL` — PostgreSQL connection string
- `RENKONOS_OLLAMA_HOST` — Ollama base URL for local inference
- `RENKONOS_LOG_LEVEL` — optional log level override
- `RENKONOS_HOME` — optional settings directory override

### Common commands

```bash
bun run qa                # lint + typecheck + unit tests
bun run typecheck         # per-package TypeScript check
bun run test              # unit tests (*.spec.ts)
bun run mcp               # run MCP server locally
bun run dashboard         # run dashboard dev server
bun run ingestion-worker  # run ingestion queue worker
```

For contributor conventions and agent guidelines, see [AGENTS.md](AGENTS.md) and [KNOWN_GAPS.md](KNOWN_GAPS.md).

---

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
