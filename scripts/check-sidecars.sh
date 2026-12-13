#!/usr/bin/env bash
# Quality gate for the Python sidecar layer (services/*): ruff lint + format
# and strict mypy (pydantic plugin), all against the shared configs
# services/ruff.toml and services/mypy.ini.
set -euo pipefail

cd "$(dirname "$0")/../services"

sidecars=(
  "sidecar-common:sidecar_common"
  "extraction-sidecar:app.py"
  "resolution-sidecar:app.py"
  "tts-sidecar:app.py"
  "stt-sidecar:app.py"
)

for entry in "${sidecars[@]}"; do
  dir="${entry%%:*}"
  target="${entry##*:}"
  echo "== ${dir}"
  (
    cd "${dir}"
    uv sync --frozen --quiet
    uv run --frozen ruff check .
    uv run --frozen ruff format --check .
    uv run --frozen mypy --config-file ../mypy.ini "${target}"
  )
done
