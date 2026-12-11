# Extraction sidecar (GLiNER + GLiREL)

Optional CPU service that offloads per-chunk entity + relation extraction from
the ingestion LLM call. Zero-shot: entity and relation label sets are supplied
per request by RenkonOS (`EntityTypeSchema` labels + a curated relation
vocabulary). RenkonOS treats any failure here as non-fatal and falls back to
the LLM extractor.

## Run via docker compose

```bash
RENKONOS_EXTRACTION_SIDECAR_URL=http://extraction-sidecar:80 \
RENKONOS_EXTRACTION_SIDECAR_TOKEN=local-dev-token \
docker compose --profile extraction up
```

The worker reads `RENKONOS_EXTRACTION_SIDECAR_URL` + `_TOKEN`; unset → extraction
runs on the existing LLM path unchanged.

Loading GLiNER + GLiREL peaks around ~4 GB RAM; give Docker enough headroom or
the container OOMs (exit 137) during model load.

The models load lazily when `/ready` or the first `/extract` request arrives.
`GET /health` is only a liveness probe and returns before model loading;
`GET /ready` loads both models and returns 200 only when extraction is usable.
Use `/ready` for deployment checks and warm-up. A host-side process uses
`http://localhost:8086`; a Compose app uses `http://extraction-sidecar:80`.

## Endpoint

```
POST /extract
Authorization: Bearer <SIDECAR_TOKEN>
{ "text": "...", "entity_labels": ["Person", ...],
  "relation_labels": ["works_at", ...], "threshold": 0.5 }

-> { "entities":  [{ "text", "label", "score", "start", "end" }],
     "relations": [{ "from", "to", "label", "score" }] }
```

`relations` is always `[]` unless `GLIREL_MODEL` is set — see below.

`GET /health` returns `{"status":"ok"}` immediately. `GET /ready` returns
`{"status":"ready"}` after GLiNER (and GLiREL, when configured) are loaded.

## Config (env)

| var | default | note |
|-----|---------|------|
| `SIDECAR_TOKEN` | — | Bearer token the caller must present (required) |
| `GLINER_MODEL` | `urchade/gliner_small-v2.1` (local) / `urchade/gliner_multi-v2.1` (prod) | zero-shot NER model; the `-v2.1` pin is load-bearing (v0/v1 are CC-BY-NC-4.0) |
| `GLIREL_MODEL` | — (relations disabled) | zero-shot RE model; `glirel_beta` requires `glirel<1.0` |

### Relation extraction is opt-in

`GLIREL_MODEL` has no default because `jackboyla/glirel-large-v0` — the only
practical checkpoint — is **CC BY-NC-SA 4.0**, which forbids commercial use and
must not be reachable from a default configuration (#235). With it unset the
sidecar does NER only and RenkonOS takes relations from the LLM extractor.

Set it (`GLIREL_MODEL=jackboyla/glirel-large-v0`) only for non-commercial use,
or with a checkpoint whose licence you have verified.

Consequence worth knowing: `extractWithSidecar`
([packages/graph/extraction-sidecar.ts](../../packages/graph/extraction-sidecar.ts))
takes its fast path whenever the sidecar returns *any* candidate, so with
relations disabled an enabled sidecar contributes entities and no edges for
those chunks. Leave the sidecar off (the default) to keep the LLM extractor
producing both.

## Local dev (no docker)

Uses [uv](https://docs.astral.sh/uv/) — `pyproject.toml` + `uv.lock` are the
source of truth (no `requirements.txt`).

```bash
uv sync                                   # create .venv from the lockfile
SIDECAR_TOKEN=dev uv run uvicorn app:app --port 8086
curl -sS -f localhost:8086/ready
curl -s localhost:8086/extract -H 'authorization: Bearer dev' \
  -H 'content-type: application/json' \
  -d '{"text":"Bill Gates founded Microsoft.","entity_labels":["Person","Organization"],"relation_labels":["founded"]}'
```

Lint + type-check use the shared configs `services/ruff.toml` + `services/mypy.ini`
(all sidecars at once: `bun run check:sidecars` from the repo root):

```bash
uv run ruff check . && uv run ruff format --check . && uv run mypy --config-file ../mypy.ini app.py
```

> Model ids/versions are a starting point; pin against the eval harness before
> flipping any default.
