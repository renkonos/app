# STT sidecar (whisper.cpp)

Optional CPU service for push-to-talk dictation in the dashboard composer: the
user holds the mic, speaks, and the transcript fills the input for review
before sending. RenkonOS treats any failure here as non-fatal — the composer
text is left untouched.

Runs [whisper.cpp](https://github.com/ggerganov/whisper.cpp) via
[pywhispercpp](https://github.com/absadiki/pywhispercpp) (batch, CPU, plain
HTTP). The ggml weights are open and download on first run into the mounted
cache volume — no HF token needed.

## Run via docker compose

```bash
RENKONOS_STT_SIDECAR_URL=http://stt-sidecar:80 \
RENKONOS_STT_SIDECAR_TOKEN=local-dev-token \
docker compose --profile stt up
```

The dashboard reads `RENKONOS_STT_SIDECAR_URL` + `_TOKEN`; unset → the mic
button does not render and the composer behaves exactly as before.

## Endpoint

```
POST /stt
Authorization: Bearer <SIDECAR_TOKEN>
Content-Type: multipart/form-data
file=<recorded audio blob>

-> { "text": "the transcript" }
```

The upload is transcoded to 16 kHz mono WAV with ffmpeg before transcription,
so any container format the browser's `MediaRecorder` produces (webm/opus)
works. `GET /health` returns `{"status":"ok"}`.

## Config (env)

| var | default | note |
|-----|---------|------|
| `SIDECAR_TOKEN` | — | Bearer token the caller must present (required) |
| `STT_MODEL` | `base.en` | whisper.cpp model (`tiny.en`, `base.en`, `small.en`, ...) |
| `STT_MODELS_DIR` | `/opt/whisper-models` | model dir; the default model is baked into the image here |
| `STT_THREADS` | `4` | inference threads |

The default `STT_MODEL` weights are baked into the image at build (a runtime
download can be interrupted, leaving a truncated file that segfaults
whisper.cpp). Setting `STT_MODEL` to a non-baked model downloads it on first
start into `STT_MODELS_DIR`.

## Local dev (no docker)

Uses [uv](https://docs.astral.sh/uv/) — `pyproject.toml` + `uv.lock` are the
source of truth (no `requirements.txt`). Needs `ffmpeg` on `PATH`.

```bash
uv sync                                   # create .venv from the lockfile
SIDECAR_TOKEN=dev uv run uvicorn app:app --port 8089
curl -s localhost:8089/stt -H 'authorization: Bearer dev' \
  -F file=@sample.webm
```

Lint + type-check use the shared configs `services/ruff.toml` + `services/mypy.ini`
(all sidecars at once: `bun run check:sidecars` from the repo root):

```bash
uv run ruff check . && uv run ruff format --check . && uv run mypy --config-file ../mypy.ini app.py
```
