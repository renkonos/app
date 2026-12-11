# Product with seams, not a published framework

RenkonOS looks, from the inside, like a framework already: fifteen workspace
packages, ports-and-adapters in `content-extract`, a provider interface in
`inference`, a canonical tool registry in `agent-tools`. The obvious next move is
to publish those packages and let other people build self-hosted
knowledge-backed apps on top. This ADR declines that move, and says what we do
instead.

## Context

Measured on the repo at the time of writing:

- ~130k LOC total. `apps/dashboard` is ~52k of it — roughly 40%, all
  product-specific.
- Dependency gravity is concentrated: ~382 imports of `@renkonos/core`, ~126 of
  `@renkonos/storage`. Everything else is downstream of those two.
- Every package is `private: true` with no version discipline, no changelogs, no
  deprecation policy.
- Postgres + Drizzle + pgvector are welded into `packages/storage` (~14k LOC).
  Repository interfaces exist; a genuinely swappable store does not.
- Consumer count for a hypothetical framework API: one. Us.

Three things follow. **A framework tax is real and permanent**: semver,
migration guides, plugin-API stability, and issue triage, paid every release in
exchange for a benefit that is currently hypothetical. **The demand is on the
wrong axis**: self-hosters want `docker compose up` to work, not a set of npm
packages to assemble. **And the headline framework promise — bring your own
database — is one we cannot keep** without gutting the storage layer; a promise
that cannot be kept is worse than no promise.

Meanwhile the modularity people actually want is already shipped: MCP. Any
client can consume RenkonOS capabilities over a versioned tool surface without
knowing a thing about our internals.

## Decision 1 — Packages stay private; no npm surface

All `@renkonos/*` packages remain `private: true`. No publishing, no semver
contract, no public API docs. Internal refactors stay internal refactors.

This preserves option value at zero cost. Extraction is always available later;
un-publishing is not.

## Decision 2 — MCP is the plugin system

External extensibility is served over MCP, not by importing packages. The
contract is tool names plus their Zod input/output schemas — much cheaper to keep
stable than a module API, and already exercised by real clients. Investment goes
into more tools, better tool descriptions, transport, and auth.

## Decision 3 — Four seams are contracts; everything else is foundation

These four are documented, tested, and kept cheap to extend
([`docs/EXTENDING.md`](../EXTENDING.md)):

| Seam | Port |
|------|------|
| Inference provider (embed / complete / chat) | `packages/inference/provider.ts` |
| Content extractor | `packages/content-extract/port.ts` |
| Web search provider | `packages/web/search.ts` |
| Agent tool (capability) | `packages/agent-tools/types.ts` |

`content-extract` is the reference shape (ADR 0003): the only seam where adding
an adapter touches nothing outside its own package.

Storage, the dashboard, and the ingestion pipeline stages are explicitly **not**
seams. We do not claim the database is swappable.

## Decision 4 — `packages/core` is the shared vocabulary and stays dependency-free

`core` holds Zod schemas, settings, and domain types, and imports no other
`@renkonos/*` package and no UI framework. This is true today and is now pinned
by `packages/core/boundary.spec.ts`.

The rule that keeps it true: a provider *id* and its settings block live in
`core`; the provider *implementation* lives in its own package. Dashboard-shaped
types never move in.

## Decision 5 — Distribution is the product surface

Effort that would have gone into publishing goes into one-command self-hosting:
a correct pre-built image reference, auto-run migrations, an `.env` example that
works, and honest install docs (`docs/INSTALL.md`,
`docker-compose.dist.yml`).

## Consequences

- Refactoring stays cheap. No consumer negotiation, no deprecation windows.
- Extensibility work is demand-driven: a contributor adds a provider or a tool by
  following a recipe, without us shipping an API.
- We keep no promise about database portability, and say so in the docs.
- Someone who wants a package standalone must fork or consume MCP. Acceptable at
  N=1.

## Revive triggers

Extract and publish a package only when **all** of these hold:

1. Someone other than us builds a second application on RenkonOS.
2. That consumer names a specific package they need standalone, from friction
   they actually hit.
3. The dependency edges that package needs are already behind interfaces (the
   storage repositories are the usual blocker).

Then extract that one package, bottom-up. Not the monorepo.
