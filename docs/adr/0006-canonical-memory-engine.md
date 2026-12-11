# Canonical memory engine: observations are the unit of truth, relations are projections, break freely

RenkonOS grew a capable but uneven surface: ingestion is a first-class, durable pipeline, yet the *memory* operations an agent actually reasons over — recall, remember, correct, forget, time-travel — are scattered across `artifact_*` and `graph_*` verbs, and the graph's atom of truth (`evidence`, a bare entity/relation ↔ chunk link) carries no claim, no stance, no provenance span, and no validity. Creation is welded into the ingest pipeline, so there is no clean way to add, correct, or retract a single fact; the only post-ingest mutations are `graph_merge_entities` and `graph_feedback`. The canonical-memory-engine campaign (#119–#124) plus the grounding/stance work (#93, #108) all want the same missing thing: a *claim* with a source, a stance, a confidence, and a time it was true. This ADR defines that model and the single coherent verb surface over it.

**Constraint — no backwards compatibility (explicit project decision).** There are no external users yet. Breaking tool names, tool signatures, and the database/data model is allowed and encouraged wherever it yields a cleaner canonical design. There is no dual-naming layer, no alias profile, and no migration burden for outside consumers. The only migration we owe is our own data (evidence → observations), described below. Subsequent surface/data-model slices (#120–#124) implement this spec.

## Decision 1 — Observations are first-class; relations are a projection over them

We introduce an **`observation`** table as the atom of memory: a single claim, grounded in a source span, with a stance, a confidence, and a validity window. `evidence` is removed; its rows migrate into observations. `relations` is kept but demoted to a **derived projection** — a relation `(from, type, to)` exists because one or more observations assert it; its weight, confidence, and validity aggregate from its backing observations. Entities and the relation graph keep their natural keys and HNSW embedding index; only their *source of truth* changes.

```
observation
  id               uuid pk
  workspaceId      uuid  NN  fk -> workspaces
  chunkId          uuid  NN  fk -> chunks (cascade)        # provenance
  subjectEntityId  uuid  NN  fk -> entities (cascade)
  predicate        text  null                              # null => bare mention
  objectEntityId   uuid  null fk -> entities (cascade)
  claim            text  NN                                # verbatim span (#108 grounding)
  stance           text  NN  default 'asserted'           # asserted|denied|hypothetical (#93)
  confidence       double NN default 1.0
  validFrom        timestamptz null
  validTo          timestamptz null
  createdAt        timestamptz NN
  unique (workspaceId, chunkId, subjectEntityId, predicate, objectEntityId)

relation  (derived index over observations; kept for fast traversal + Hebbian weight)
  ... existing columns ...
  validFrom/validTo  = min(validFrom)/open-or-max(validTo) of backing observations
  weight/confidence  = aggregate of backing observations + feedback
```

A `claim` must be a verbatim substring of its source chunk — grounding (#108) becomes a schema-level guarantee rather than loose jsonb, and an ungrounded extracted fact is dropped at write time. `stance` gives claims-vs-facts (#93) a typed home. A bare entity mention is an observation with `predicate = null`; a full claim carries `predicate` + `objectEntityId`.

## Decision 2 — Valid-time only; as-of queries close-on-supersede

Validity is **valid-time only** (when a fact was true in the world). We do *not* add transaction-time / bitemporality — "what did we believe on date X" is out of scope (audit of belief belongs to #97, not the memory model). `validFrom`/`validTo` already exist on `relations`; we extend the same pair to `observations` and make them the canonical carrier. The as-of query (#121) filters both:

```
as-of(t):  validFrom <= t  AND  (validTo IS NULL OR validTo > t)
```

Correction is **supersede-on-write**: `graph_update_relation` (and a corrected observation) closes the prior fact by setting `validTo = now()` rather than deleting it, so history is retained and time-travel is lossless. A `validTo <= now()` fact is a *former* fact — kept, badged, filterable — matching the existing relation semantics.

## Decision 3 — Workspace stays the sole scope; sub-scoping is a reserved seam

`workspaceId` remains the only isolation boundary, exactly as today, and continues to come from the call context (never tool input). We **defer** user/agent/session sub-scoping: no `agentId`/`sessionId`/scope-key columns are added now (YAGNI — no concrete multi-agent consumer exists). The ADR reserves the seam: sub-scoping is a future, additive extension whose **revive trigger** is a concrete multi-agent or multi-session consumer that needs intra-workspace isolation. Adding it later is a nullable-column migration plus a recall filter, not a re-architecture.

## Decision 4 — Canonical verb surface (final names)

Descriptive prefixes are kept (`memory_*`, `artifact_*`, `graph_*`, `workspace_*`); the blessed renames are applied (`artifact_search` → `memory_recall`, `evidence` → `observation`, `artifact_ingest` → `memory_remember`); the campaign verbs are folded in. The reference memory-server vocabulary (`read_graph`, `open_nodes`, `create_entities`, `add_observations`) is **not** adopted.

**`memory_*` — agent-facing recall/remember umbrella**
- `memory_recall` — hybrid (vector + lexical + graph) retrieval; optional `asOf`, graph context. *(was `artifact_search`)*
- `memory_remember` — atomic ingest **+** extract of text in one call (#122). *(was `artifact_ingest`)*
- `memory_describe` — introspect the surface: workspace stats, counts, available types/verbs (#124).

**`artifact_*` — source documents**
- `artifact_get` — read a source by id.
- `artifact_update` — replace/patch content; re-chunk, re-extract, orphan-cleanup (#123).
- `artifact_forget` — delete artifact + cascade chunks/observations (#120).
- `artifact_extract_graph` — backfill extraction on an existing artifact.
- `artifact_ingest_web` / `artifact_ingest_repo` / `artifact_ingest_git` — source adapters that delegate to the remember pipeline.

**`graph_*` — entities, relations, observations**
- `graph_search` — find an entity by name/alias.
- `graph_get_neighborhood` — an entity's relations; `asOf`-filterable (#121).
- `graph_get_observations` — claims + source spans for an entity/relation. *(was `graph_get_evidence`)*
- `graph_add_observations` — add first-class observations (#123).
- `graph_update_relation` — correct/supersede a relation, closing `validTo` (#123, #121).
- `graph_forget_entity` / `graph_forget_relation` — retract (#120).
- `graph_merge_entities` / `graph_suggest_merges` / `graph_feedback` — unchanged.

**`workspace_*`** — `workspace_list` / `workspace_create` / `workspace_update` / `workspace_drift` (unchanged).

**Utility** — `extract` (preview extraction, no persist), `health_check` (MCP diagnostic).

**Considered:** *Keeping evidence-as-observation* (mutate evidence rows, push span/stance into `metadata` jsonb) — rejected: grounding and stance are core to the memory model and deserve schema enforcement, not unenforced jsonb. *Full bitemporality* — rejected as premature complexity (four temporal columns and a second query axis on every read) for a "what did we believe" capability nothing yet needs; revive via #97 if audit-of-belief becomes a goal. *Adding sub-scoping now* — rejected as speculative (YAGNI). *Noun-first verbs* (`entity_*`, `relation_*`, `observation_*` dropping the `graph_` prefix) — rejected as gratuitous churn over the established `graph_` grouping; the targeted renames buy most of the clarity. *Reference-server alias profile* — see non-goal below.

**Consequences:** The migration we owe ourselves is real but bounded — `evidence` rows become observations (entity-mention rows → `predicate = null`; relation-evidence rows → subject/predicate/object lifted from the relation), and `relations` flips from source-of-truth to a derived index recomputed from observations. Extraction must emit a verbatim `claim` span or the observation is dropped, which will *lower* raw extraction counts and is the correct, honest behavior (it kills fabricated edges). Recall and graph reads gain an `asOf` parameter that defaults to "now". The `memory_*` umbrella gives agents one obvious entry point (`recall` / `remember` / `describe`) while the `artifact_*` / `graph_*` primitives stay available for precise operations. Because there is no alias layer, anything built against the old `artifact_search` / `graph_get_evidence` / `artifact_ingest` names breaks at once — acceptable under the no-backcompat constraint, and the reason this ADR lands before the implementation slices.

## Non-goal (explicit, deferred)

Reference memory-server name compatibility — a drop-in `read_graph` / `open_nodes` / `create_entities` / `add_observations` alias profile — is **not** built. RenkonOS keeps its descriptive, domain-specific surface. **Revive trigger:** a concrete external consumer that requires drop-in compatibility with the reference memory server's tool names. Until then, adopting that vocabulary would only blur the canonical surface (YAGNI).
