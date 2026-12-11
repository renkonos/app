# TTS sidecar (Kyutai pocket-tts)

Optional CPU service that gives the dashboard chat a voice: the assistant's
streamed replies are synthesized sentence-by-sentence and played in the
browser. `/tts` streams raw PCM back as pocket-tts renders it (rather than
buffering a whole WAV file), so playback of a sentence can start before the
sidecar has finished synthesizing all of it. RenkonOS treats any failure here
as non-fatal — TTS errors surface as a muted state and the text stream is
unaffected.

[pocket-tts](https://github.com/kyutai-labs/pocket-tts) (~100M params,
CC-BY-4.0) is CPU-first: ~200ms first audio, ~6x real-time on 2 CPU cores.

## Gated model (HF token)

The [kyutai/pocket-tts](https://huggingface.co/kyutai/pocket-tts) HF repo is
gated: accept the license on Hugging Face, then either

- **bake at build** (recommended): `just build-sidecar tts` with `HF_TOKEN=hf_...
  tts-sidecar` — weights + default voice state land in the image layer, no
  token needed at runtime; or
- **download at runtime**: set `HF_TOKEN` as a container env; weights land in
  the `renkonos-tts-cache` volume on first start.

## Run via Dagger + Compose

```bash
HF_TOKEN=hf_... just build-sidecar tts
RENKONOS_TTS_SIDECAR_URL=http://localhost:8088 \
RENKONOS_TTS_SIDECAR_TOKEN=local-dev-token \
just sidecar tts
```

The dashboard reads `RENKONOS_TTS_SIDECAR_URL` + `_TOKEN`; unset → voice
controls don't render and chat behaves exactly as before.

## Endpoint

```
POST /tts
Authorization: Bearer <SIDECAR_TOKEN>
{ "text": "Hello world.", "voice": "alba" }

-> streamed 16-bit signed little-endian PCM, mono, no container
   (X-Sample-Rate header carries the sample rate, typically 24000)
```

`voice` is optional (defaults to `TTS_VOICE`); accepts a preset name
(`alba`, `marius`, `javert`, ...), a local wav path, or an
`hf://kyutai/tts-voices/...` URI. `GET /health` returns `{"status":"ok"}`.

## Config (env)

| var | default | note |
|-----|---------|------|
| `SIDECAR_TOKEN` | — | Bearer token the caller must present (required) |
| `TTS_VOICE` | `alba` | default voice, warmed at startup |
| `HF_TOKEN` | — | HF auth for the gated model (runtime download path only) |

## Local dev (no docker)

Uses [uv](https://docs.astral.sh/uv/) — `pyproject.toml` + `uv.lock` are the
source of truth (no `requirements.txt`).

```bash
uv sync                                   # create .venv from the lockfile
SIDECAR_TOKEN=dev HF_TOKEN=hf_... uv run uvicorn app:app --port 8088
curl -s localhost:8088/tts -H 'authorization: Bearer dev' \
  -H 'content-type: application/json' \
  -d '{"text":"Hello from RenkonOS."}' -o out.wav
```

Lint + type-check use the shared configs `services/ruff.toml` + `services/mypy.ini`
(all sidecars at once: `bun run check:sidecars` from the repo root):

```bash
uv run ruff check . && uv run ruff format --check . && uv run mypy --config-file ../mypy.ini app.py
```
