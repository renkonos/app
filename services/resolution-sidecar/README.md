# Entity-resolution sidecar (Splink / Fellegi-Sunter)

Optional CPU service that scores candidate entity-merge pairs with
[Splink](https://github.com/moj-analytical-services/splink) probabilistic
record linkage, giving RenkonOS a calibrated, *explainable* third merge-candidate
source alongside the normalized-key heuristic and the pgvector cosine path.

**Stateless** — RenkonOS POSTs the workspace's entity rows per request and
Splink runs Fellegi-Sunter on an in-memory DuckDB backend. No database
connection, no model download. RenkonOS treats any failure here as non-fatal
and simply omits the Splink candidates.

## Run via docker compose

```bash
RENKONOS_SPLINK_URL=http://resolution-sidecar:80 \
RENKONOS_SPLINK_TOKEN=local-dev-token \
docker compose --profile resolution up
```

`ResolutionService` reads `RENKONOS_SPLINK_URL` + `_TOKEN`; unset → merge
suggestions run on the heuristic + embedding paths unchanged.

## Endpoint

```
POST /candidates
Authorization: Bearer <SIDECAR_TOKEN>
{ "entities": [{ "id": "...", "name": "...", "aliases": ["..."], "type": "Organization" }],
  "threshold": 0.7 }

-> { "pairs": [{ "a_id", "b_id", "match_probability", "explanation" }] }
```

`match_probability` is Splink's Fellegi-Sunter posterior; `explanation` names
the comparison levels that fired (e.g. `name: jw>=0.92; type: exact; alias:
shared`). `GET /health` returns `{"status":"ok"}`.

## Calibration

Fixed priors: the m/u probabilities in `app.py` `SETTINGS` are hand-authored, so
`predict()` needs no EM training pass and results are deterministic. EM-based
calibration is a follow-up (needs a persistent SQL backend — see the #166 plan's
Option 2/3).

## Config (env)

| var | default | note |
|-----|---------|------|
| `SIDECAR_TOKEN` | — | Bearer token the caller must present (required) |

## Local dev (no docker)

Uses [uv](https://docs.astral.sh/uv/) — `pyproject.toml` + `uv.lock` are the
source of truth (no `requirements.txt`).

```bash
uv sync                                   # create .venv from the lockfile
SIDECAR_TOKEN=dev uv run uvicorn app:app --port 8087
curl -s localhost:8087/candidates -H 'authorization: Bearer dev' \
  -H 'content-type: application/json' \
  -d '{"entities":[
        {"id":"a","name":"OpenAI","aliases":["Open AI"],"type":"Organization"},
        {"id":"b","name":"Open-AI","aliases":[],"type":"Organization"}],
      "threshold":0.7}'
```

Lint + type-check use the shared configs `services/ruff.toml` + `services/mypy.ini`
(all sidecars at once: `bun run check:sidecars` from the repo root):

```bash
uv run ruff check . && uv run ruff format --check . && uv run mypy --config-file ../mypy.ini app.py
```

> Smoke-tested live (Splink 4.0.6 / DuckDB): settings dict accepted, DuckDB SQL
> runs, `predict()` yields the expected columns. The m/u priors are still
> hand-tuned guesses — calibrate against real data before flipping any default.
