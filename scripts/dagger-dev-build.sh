#!/usr/bin/env bash
# Build the shared Bun image via Dagger (type-safe IaC source of truth).
#
# Used by:
#   - Tilt custom_build() — sets $EXPECTED_REF
#   - `just build-app` / plain shell — defaults to renkonos-app:latest
#
# export-image writes straight into the local Docker daemon (no tarball).
set -euo pipefail
EXPECTED_REF="${EXPECTED_REF:-renkonos-app:latest}"
dagger call -m ./dagger dev-image --source=. export-image --name="$EXPECTED_REF"
