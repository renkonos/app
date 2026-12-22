# Extending RenkonOS

RenkonOS is a self-hosted product, not a published framework
([ADR 0007](adr/0007-seams-not-framework.md)). Every package stays
`private: true`; there is no npm surface and no semver contract. Extension
happens through four internal **seams** plus configuration — and, for external
consumers, through MCP.

| Seam | Port | Add one by |
|------|------|-----------|
| [Inference provider](#seam-1-inference-provider) | `packages/inference/provider.ts` | New class + enum arm + factory arm |
| [Content extractor](#seam-2-content-extractor) | `packages/content-extract/port.ts` | New adapter + registry entry |
| [Web search provider](#seam-3-web-search-provider) | `packages/web/search.ts` | New factory fn + union arm + settings literal |
| [Agent tool (capability)](#seam-4-agent-tool-capability) | `packages/agent-tools/types.ts` | `defineTool` + `TOOL_NAMES` + registry entry |

Everything else — Postgres, Drizzle, the dashboard, the ingestion pipeline
stages — is foundation, not seam. See [Not seams](#not-seams).

---

## Seam 1: Inference provider

Embeddings and completions both route through one interface, so nothing
downstream knows whether it is talking to a local Ollama or a hosted API.

**Port:** `InferenceProvider` in [`packages/inference/provider.ts`](../packages/inference/provider.ts)
— `embed`, `embedBatch`, `complete`, `chat`, `getDefaultEmbeddingModel`,
`verifyAvailability`. All fallible methods return `ResultAsync`; nothing throws.

**Existing adapters:** `ollama-provider.ts`, `openrouter-provider.ts`,
`openai-compatible-provider.ts`, `claude-cli-provider.ts` (completion only:
spawns `claude -p` instead of HTTP, and its `embed` returns
`ClaudeCliError("unsupported")`; pair it with an embedding provider).

### Recipe

1. **Declare the provider id.** Add a literal to `InferenceProviderSchema` in
   [`packages/core/llm/inference-provider.ts`](../packages/core/llm/inference-provider.ts).
   This is the one core change the seam requires — the id is part of the
   settings schema, so it must live where settings are validated.
2. **Add credentials/host to settings.** Extend the `inference` block in
   [`packages/core/settings/settings.ts`](../packages/core/settings/settings.ts)
   with the provider's own sub-object (base URL, API key, model pins), matching
   the shape the existing providers use.
3. **Implement the class** in `packages/inference/<name>-provider.ts`. Reuse the
   shared helpers rather than re-deriving them:
   - [`wire.ts`](../packages/inference/wire.ts) — every backend RenkonOS targets
     speaks an OpenAI-shaped dialect for tools, tool-call arguments, and content
     parts. Parse responses through these helpers.
   - [`request-timeout.ts`](../packages/inference/request-timeout.ts) — bounded
     HTTP so a hung provider cannot stall a pipeline.
   - [`embedding-prefix.ts`](../packages/inference/embedding-prefix.ts) — apply
     the model's query-vs-document instruction prefix; skipping this silently
     degrades retrieval quality.
4. **Wire the factory arm.** Add a `.with("<id>", …)` branch to `buildConcrete`
   in [`packages/inference/factory.ts`](../packages/inference/factory.ts). The
   `match(...).exhaustive()` call makes step 1 without step 4 a typecheck error.
5. **Export it** from [`packages/inference/index.ts`](../packages/inference/index.ts).
   The dashboard chat agent does not use this class: add the provider's TanStack
   AI adapter to `modelFor` in
   [`apps/dashboard/src/server/agent/model.ts`](../apps/dashboard/src/server/agent/model.ts).
6. **Test it** — mirror `ollama-provider.spec.ts`: inject `fetchImpl`, assert on
   the wire payload, assert `Err` shapes. No live network in unit specs.

You get for free, without touching your class:

- **Logging** — `createInferenceProvider` wraps every provider in
  `LoggingInferenceProvider`.
- **Hybrid routing** — a user can set `inference.embeddingProvider` and
  `inference.completionProvider` to different backends and
  `HybridInferenceProvider` dispatches per method.
- **Model catalog defaults** — resolved pins arrive as `ResolvedDefaultsMap`;
  read them, don't hardcode model names.

---

## Seam 2: Content extractor

The reference implementation of the pattern, and the only seam that needs **no**
change outside its own package. See
[ADR 0003](adr/0003-content-extractor-ports-and-adapters.md).

**Port:** [`packages/content-extract/port.ts`](../packages/content-extract/port.ts)
— an `ExtractorAdapter` is `{ id, canHandle, extract }`. `extract` is pure: bytes
and identity in, text out, no DB and no network, so every adapter is unit-testable
in isolation. Failures are an `ExtractError` with a branchable `code`.

### Recipe

1. **Write the adapter** in `packages/content-extract/adapters/<format>.ts`.
   Sniff magic bytes with `startsWith` from the port; fall back to extension.
   Return `format: "markdown" | "plaintext"` — this drives the artifact's type.
2. **Register it** in `defaultRegistry` in
   [`registry.ts`](../packages/content-extract/registry.ts). **Order matters:**
   signature-based adapters first, extension-based next, `plaintextAdapter`
   stays last as the UTF-8 last resort.
3. **Export it** from [`index.ts`](../packages/content-extract/index.ts).
4. **Test it** with a fixture-byte spec beside the adapter. If the adapter shells
   out to a subprocess, add a parity spec (see `adapters/pdf-binary-parity.spec.ts`).

Heavy or untrusted parsers should run through
[`spawn-isolated.ts`](../packages/content-extract/spawn-isolated.ts) rather than
in-process, so a malformed document cannot take down the worker.

---

## Seam 3: Web search provider

**Port:** `WebSearchProvider` in [`packages/web/search.ts`](../packages/web/search.ts)
— `{ name, search(query) }` over the neutral `WebSearchQuery` / `WebSearchResponse`
pair. Callers (`web_search`, the browser sandbox's `search.web(...)`) never learn
which engine is configured.

**Existing adapters:** Brave, Tavily, SearXNG — all in that one file.

### Recipe

1. **Add the literal** to `WebSearchProviderName` in `packages/web/search.ts`
   *and* to the `web.search.provider` union in
   [`packages/core/settings/settings.ts`](../packages/core/settings/settings.ts).
2. **Write `create<Name>Provider`** in `search.ts`: build the client with
   `createHttpClient` from `@renkonos/core`, parse the response through a Zod
   schema via `parseWith`, and map into `WebSearchHit[]`.
3. **Normalize the query.** Site restriction is folded in as a `site:` operator
   (`withSite`) rather than a native parameter, because every engine understands
   it and none share a parameter name. Map `freshness` to the engine's own
   vocabulary. Cap results with `clampLimit` — locally, if the engine has no
   count parameter.
4. **Wire `createWebSearchProvider`.** Add the `provider === "<name>" && <credential>`
   branch.
5. **Honour the degradation contract.** Return `undefined` when the provider is
   `"none"` or its credential is missing — never throw at call time. Callers turn
   `undefined` into a clear "search is unconfigured" message instead of a
   provider-shaped error.
6. **Test it** by injecting `fetchImpl` (see `search.spec.ts`).

---

## Seam 4: Agent tool (capability)

The widest seam, and the one external consumers actually reach: MCP is the
plugin system. A tool written once is served by both adapters — the MCP server
and the dashboard chat agent.

**Port:** `SharedTool` in [`packages/agent-tools/types.ts`](../packages/agent-tools/types.ts).
Zod schemas for `input`/`output`, and `execute(args, services, ctx)` returning
`ResultAsync`. Protocol awareness lives in adapters, never in `execute`.

### Recipe

1. **Define the tool** in `packages/agent-tools/<verb-noun>.ts` with
   `defineTool({ … })`, which infers the input/output generics so the whole tool
   is one call in one file.
2. **Declare its behaviour flags honestly:**
   - `writes` — factual: does `execute` mutate persistent state?
   - `mutating` — policy: should HITL adapters gate it behind approval? Implies
     `writes`.
   - `idempotent` — meaningful for writers only; surfaced to MCP hosts as
     `idempotentHint` so a retry can skip re-approval.
   - `openWorld` — reaches outside RenkonOS's own store.
   - `timeoutMs` — only when the default per-call budget is wrong. Long pollers
     use `LONG_RUNNING_TOOL_TIMEOUT_MS`, sized *above* the executor's own
     internal wait so the wrapper is the outer bound.
   [`registry-invariants.spec.ts`](../packages/agent-tools/registry-invariants.spec.ts)
   fails on drift: a gated read, or a write that forgot `mutating` and is not on
   the reviewed allowlist.
3. **Take services, don't construct them.** Everything `execute` needs comes from
   `AgentToolServices`. Capabilities that may be absent (`webSearch`, `webFetcher`,
   `browser`) are optional — degrade with a clear message rather than assuming
   they are wired.
4. **Respect `ToolCtx`.** Scope every query by `ctx.workspaceId`, thread
   `ctx.signal` into I/O, and emit `ctx.onProgress` ticks from anything that
   blocks on real work.
5. **Register the name** in `TOOL_NAMES` in
   [`tool-name.ts`](../packages/agent-tools/tool-name.ts) and add the entry to
   `sharedTools` in [`index.ts`](../packages/agent-tools/index.ts). The
   `Record<ToolName, SharedTool>` type makes a name without a registration — or
   a registration without a name — a typecheck error.
6. **Only if the tool is adapter-specific**, add it to `MCP_ONLY` or
   `DASHBOARD_ONLY` instead. Both adapters key their registries off these lists:
   [`apps/mcp-server/tools/default-tools.ts`](../apps/mcp-server/tools/default-tools.ts)
   and [`apps/dashboard/src/server/agent/tools/`](../apps/dashboard/src/server/agent/tools).
7. **Test it** with a spec beside the tool, stubbing services.

### Consuming RenkonOS from outside

Don't import packages. Point an MCP client at the server — `.mcp.json` at the
repo root is the canonical config, and `docs/MCP_INTEGRATION.md` covers
transports and auth. That surface is versioned by tool name and Zod schema,
which is a far cheaper contract to keep than an npm API.

---

## Not seams

Treating these as pluggable would be a promise the codebase cannot keep:

| Area | Why it's foundation |
|------|--------------------|
| `packages/storage` | ~14k LOC of Drizzle repositories against Postgres + pgvector. Repository interfaces exist, but "swap the database" is not supported. |
| `apps/dashboard` | ~40% of repo LOC and product-specific. Not a shell for other apps. |
| Ingestion pipeline stages | Chunking and extraction order are tuned against the eval harness, not configuration. |
| `packages/core` | The shared vocabulary (Zod schemas, settings, domain types). Depends on no other RenkonOS package, and `boundary.spec.ts` keeps it that way. Extend it; don't route around it. |

## Boundary rules

- `packages/core` imports **no** other `@renkonos/*` package and no UI
  framework. Enforced by
  [`packages/core/boundary.spec.ts`](../packages/core/boundary.spec.ts).
- Adapters depend on ports, never on each other.
- Provider ids and their settings live in `core`; provider *implementations* live
  in their own package.
- Fallible seam code returns `Result` / `ResultAsync`
  ([`RAILWAY_PATTERNS.md`](RAILWAY_PATTERNS.md)); throwing is for programmer
  error only.
- Unconfigured capability is a first-class state (`undefined` provider, clear
  message), not an error path.
