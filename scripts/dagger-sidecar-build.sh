#!/usr/bin/env bash
# Build a Python sidecar image via Dagger (type-safe IaC source of truth).
#
# $1 = Dagger SidecarName enum member: TTS | STT | RESOLUTION | EXTRACTION
#
# Used by:
#   - Tilt custom_build() — sets $EXPECTED_REF
#   - `just build-sidecar <name>` — defaults image tag from the enum
set -euo pipefail
name="${1:?usage: dagger-sidecar-build.sh TTS|STT|RESOLUTION|EXTRACTION}"

case "$name" in
  EXTRACTION) default_ref="renkonos-extraction-sidecar:latest" ;;
  RESOLUTION) default_ref="renkonos-resolution-sidecar:latest" ;;
  TTS) default_ref="renkonos-tts-sidecar:latest" ;;
  STT) default_ref="renkonos-stt-sidecar:latest" ;;
  *)
    echo "unknown sidecar enum: $name (want TTS|STT|RESOLUTION|EXTRACTION)" >&2
    exit 1
    ;;
esac

EXPECTED_REF="${EXPECTED_REF:-$default_ref}"

if [ -n "${HF_TOKEN:-}" ]; then
  dagger call -m ./dagger sidecar-image --source=. --name="$name" --hf-token=env:HF_TOKEN \
    export-image --name="$EXPECTED_REF"
else
  dagger call -m ./dagger sidecar-image --source=. --name="$name" \
    export-image --name="$EXPECTED_REF"
fi
