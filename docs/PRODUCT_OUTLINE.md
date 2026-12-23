# RenkonOS / Akasha — Product Outline & High-Level Specification

Last updated: 2026-07-19. For the actionable gap list and v1 shortlist, see
[KNOWN_GAPS.md](../KNOWN_GAPS.md).

## 1. Vision

RenkonOS (codename: Akasha) is an **agentic knowledge runtime** designed to
function as a programmable second brain. Rather than a traditional
note-taking tool, RenkonOS acts as a:

- Knowledge Graph Runtime
- Agent Memory Layer
- MCP-accessible Cognitive Infrastructure
- Multimodal Ingestion Engine

The system enables humans and AI agents to collaboratively build, query, and
evolve structured knowledge over time.

------------------------------------------------------------------------

## 2. Core Principles

### 2.1 Local-First but Cloud-Optional

Users can run RenkonOS locally with self-hosted models (Ollama) or connect
external providers (OpenRouter/OpenAI).

### 2.2 Agent-Native

Every operation is modeled as an action an agent can perform via MCP tools.
The shared tool registry exposes 27 tools across five families:

- `workspace_*` — list / create / update / drift
- `memory_*` — remember / describe
- `artifact_*` — ingest (text, web, repo, git repo), search, list, get,
  get_chunks, extract_graph, forget
- `graph_*` — search, neighborhood, evidence, observations, relations,
  merges, feedback, forget
- `extract` — preview extraction without persisting
- `reason` — *planned* (#94): explain how two entities connect

### 2.3 Graph + Semantic Hybrid

Knowledge is stored as:

- structured entities and relations (implemented, with confidence and
  temporal validity)
- semantic embeddings (1024-dim vectors, HNSW cosine)
- lexical BM25 index, fused with vector and graph branches via Reciprocal
  Rank Fusion, with an optional cross-encoder rerank sidecar
- auditable document history (audit log still planned, #97)

### 2.4 Programmable Memory

Developers interact with RenkonOS through domain-level APIs and MCP tools
rather than raw database queries.

------------------------------------------------------------------------

## 3. Problem Statement

Modern AI tools lack persistent, structured memory. Most systems treat
knowledge as flat documents or transient chat context.

RenkonOS solves:

- lack of durable agent memory
- fragmented knowledge sources
- poor provenance and traceability
- unreliable orchestration of AI pipelines

------------------------------------------------------------------------

## 4. Domain Model (Implemented)

### 4.1 Workspaces
Multi-tenant isolation boundary (formerly "profiles"). Every artifact,
entity, and relation is scoped by `workspace_id`.

### 4.2 Artifacts
Primary knowledge objects (documents, web clips, uploads, repo files).
Carry `metadata.sourceTrust` (`user` | `web` | `upload` | `agent`) for
provenance-aware retrieval.

### 4.3 Chunks
Retrieval units extracted from artifacts via recursive character splitting
(header-aware for Markdown).

### 4.4 Embeddings
Vector representations of chunks, linked to the inference model that
produced them (e.g. `bge-m3:latest`).

### 4.5 Entities & Relations
LLM-extracted graph nodes and edges with evidence links back to chunks.
Relations carry `confidence`, `valid_from`, `valid_to`.

------------------------------------------------------------------------

## 5. System Architecture (Current)

### 5.1 Core Packages

- **@renkonos/core**: Shared schemas (Zod), types, settings loader.
- **@renkonos/storage**: Drizzle ORM repositories for Postgres/pgvector.
- **@renkonos/inference**: Abstraction layer for LLM providers (Ollama,
  OpenRouter).
- **@renkonos/ingestion**: Pipeline logic — normalize → chunk → embed →
  extract.
- **@renkonos/search**: Hybrid retrieval (vector + BM25 + graph, RRF
  fusion, optional rerank) and result hydration.
- **@renkonos/graph**: Entity/relation extraction, resolution (semantic
  merge suggestions), graph services.
- **@renkonos/content-extract**: Ports/adapters byte→text extraction
  (PDF, Markdown, text; isolated subprocess parsing).
- **@renkonos/web**: Web fetching and HTML extraction (isolated parsing).
- **@renkonos/agent-tools**: The shared tool registry consumed by both the
  MCP server and the dashboard agent.
- **@renkonos/e2e**: Integration tests and the HotPotQA retrieval/QA eval
  harness.

### 5.2 Apps

- **dashboard**: TanStack Start web UI — chat agent, graph visualization,
  ingestion, settings, user accounts (better-auth), PWA-installable.
- **mcp-server**: Dual-transport interface (stdio & Streamable HTTP) exposing the
  shared tools to agents.
- **ingestion-worker**: Daemon draining the durable `ingestion_jobs` queue.
- **web-extractor**: Isolated web-content fetch/extraction service.

### 5.3 Sidecars (optional, Python)

- **extraction-sidecar**: GPU-accelerated graph extraction.
- **resolution-sidecar**: Splink-based probabilistic entity resolution.
- **reranker**: TEI serving `bge-reranker-v2-m3` (GPU) for cross-encoder rerank;
  `bge-reranker-base` on the CPU compose files, which cannot run v2-m3.
- **tts-sidecar / stt-sidecar**: Voice synthesis and transcription
  (local voice chat is in progress, #191).

------------------------------------------------------------------------

## 6. Storage Layer (Implemented)

### Metadata & Vector Store
- **Postgres + pgvector**: Unified storage for artifacts, chunks, graph,
  and high-dimensional vectors (HNSW + GIN indexes).
- **Drizzle ORM**: Type-safe database access with automated migrations.

### Settings
- **~/.renkonos/settings.json** (or `$RENKONOS_HOME`): Centralized user
  preferences and provider configuration. The dashboard serves a
  credential-free projection to the app shell (PR #208).

------------------------------------------------------------------------

## 7. MCP Tool Surface (Implemented)

The full shared registry (§2.2) is exposed over MCP — 27 tools spanning
workspace management, agent memory, artifact ingestion/retrieval, graph
querying/curation, and extraction preview — plus health checks. Mutating
tools are marked with `destructiveHint` for host-side approval, and
retrieved content is treated as untrusted data (see §10).

------------------------------------------------------------------------

## 8. Agent Model

Agents are treated as first-class actors.

Attributes: capabilities and permissions, audit trail (planned, #97),
execution traces (per-query trace planned, #110).

Each agent run produces structured outputs that modify knowledge state.
The dashboard agent enforces a mutation gate: mutating tools are blocked in
the same turn after retrieval tools run, as a prompt-injection backstop.

------------------------------------------------------------------------

## 9. Ingestion Pipeline

### Supported Inputs
- Raw text and paste
- Markdown (header-aware chunking)
- Web URLs (HTML, PDF, binary — isolated parsing)
- File uploads (PDF / Markdown / text)
- Git repositories and local folders / zips
- *Planned: audio ingestion, scheduled re-ingest (#96), external
  connectors (Slack / Notion / Gmail)*

### Processing Flow
Input → Normalize → Chunk → Embed → Extract graph → Index (scoped by
workspace), running through the durable `ingestion_jobs` queue.

------------------------------------------------------------------------

## 10. Security & Governance

- **Workspace isolation**: Strict database-level filtering via
  `workspace_id`.
- **User accounts**: better-auth sessions in the dashboard; API-key auth
  (X-API-Key) for Streamable HTTP MCP.
- **Ingestion safety**: untrusted parsers run in throwaway child processes
  with memory ceilings and timeouts; per-file size limits; extraction and
  chat prompts treat ingested content as data, not instructions;
  `sourceTrust` provenance on every search hit.
- **Credential hygiene**: provider credentials never reach the client
  (settings projection, PR #208).

------------------------------------------------------------------------

## 11. Technology Stack

- **Runtime**: Bun monorepo, TypeScript
- **ORM**: Drizzle (postgres-js) on Postgres + pgvector
- **AI**: Ollama (local), OpenRouter and Claude Code; TanStack AI in the dashboard agent
- **UI**: TanStack Start + Vite
- **Sidecars**: Python (uvicorn) for extraction / resolution / voice
- **Testing**: Bun test (unit + integration + HotPotQA eval harness)
- **Distribution**: Docker (dev and prod compose + GHCR images),
  standalone binaries via GitHub Releases

------------------------------------------------------------------------

## 12. Developer Experience

There is no published SDK. External clients use MCP. New inference providers,
content extractors, web search providers and agent tools plug in at four
documented seams ([EXTENDING.md](EXTENDING.md),
[ADR 0007](adr/0007-seams-not-framework.md)).

Integration docs are served as `llms.txt` / `llms-full.txt` from the
dashboard for agent consumption.

------------------------------------------------------------------------

## 13. Roadmap

### Phase 1 — Core Runtime (COMPLETED)
- [x] Multi-workspace storage isolation
- [x] Artifact ingestion pipeline
- [x] Semantic search & retrieval
- [x] Dual-transport MCP server (Streamable HTTP + stdio)
- [x] Inference provider abstraction

### Phase 2 — Graph Intelligence (COMPLETED, except claims)
- [x] Entity extraction (NER via LLM + optional GPU sidecar)
- [x] Relation linking (confidence + temporal validity)
- [x] Traversal APIs (neighborhood, evidence, graph-expanded search)
- [x] Entity resolution (semantic merge suggestions + Splink sidecar)
- [ ] Claim reasoning (claims-vs-facts model; `reason` tool #94)

### Phase 3 — Agent Ecosystem (IN PROGRESS)
- [x] Web ingestion (scraping via web-extractor)
- [x] Shared agent-tool registry + dashboard chat agent
- [x] Distribution (prod compose, GHCR, binaries)
- [ ] Local voice chat (#191)
- [ ] File system watcher (local sync)
- [ ] Workflow automation

### v1
The v1 cut (blockers, completeness, polish) is tracked in
[KNOWN_GAPS.md](../KNOWN_GAPS.md#prioritization).

------------------------------------------------------------------------

## 14. Monetization Strategy

Open-core model:

- Free: local runtime, MCP tools, ingestion pipelines
- Paid: hosted graph memory, enterprise connectors, advanced reasoning
  pipelines

------------------------------------------------------------------------

## 15. Product Positioning

RenkonOS is NOT: a note-taking app, a chatbot, a productivity tool.

RenkonOS IS: a cognitive operating system, an agent memory substrate,
programmable knowledge infrastructure.

------------------------------------------------------------------------

## 16. Future Directions

- temporal knowledge graphs
- collaborative agent teams
- explainable reasoning chains
- domain-specific memory plugins
