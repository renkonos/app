"""RenkonOS STT sidecar (whisper.cpp via pywhispercpp).

CPU push-to-talk dictation for the dashboard composer. RenkonOS treats any
error here as non-fatal: the composer text is left untouched on failure.

  POST /stt   (Authorization: Bearer <SIDECAR_TOKEN>, multipart form)
    file=<recorded audio blob>
  -> { "text": str }

The browser records with MediaRecorder (webm/opus), so the upload is
transcoded to 16 kHz mono WAV with ffmpeg before whisper.cpp sees it.
whisper.cpp ggml weights are open and download on first run into STT_MODELS_DIR.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import threading

from fastapi import Depends, HTTPException, UploadFile
from pywhispercpp.model import Model
from sidecar_common import create_app, require_token

STT_MODEL = os.environ.get("STT_MODEL", "base.en")
STT_MODELS_DIR = os.environ.get("STT_MODELS_DIR", "/data")
STT_THREADS = int(os.environ.get("STT_THREADS", "4"))
FFMPEG = shutil.which("ffmpeg") or "ffmpeg"

app = create_app("renkonos-stt-sidecar")

_model = Model(
    STT_MODEL,
    models_dir=STT_MODELS_DIR,
    n_threads=STT_THREADS,
    print_realtime=False,
    print_progress=False,
)
# whisper.cpp inference is not re-entrant; serialize requests.
_transcribe_lock = threading.Lock()


def _to_wav(src: str, dest: str) -> None:
    # Fixed argument list, no shell, and src/dest are server-generated temp
    # paths (never caller input), so the flagged injection risk does not apply.
    subprocess.run(  # noqa: S603
        [FFMPEG, "-nostdin", "-i", src, "-ar", "16000", "-ac", "1", "-f", "wav", "-y", dest],
        check=True,
        capture_output=True,
    )


@app.post("/stt")
async def stt(file: UploadFile, _: None = Depends(require_token)) -> dict[str, str]:
    audio = await file.read()
    if not audio:
        raise HTTPException(status_code=400, detail="empty upload")
    with tempfile.TemporaryDirectory() as work:
        src = os.path.join(work, "input")
        wav = os.path.join(work, "audio.wav")
        with open(src, "wb") as handle:
            handle.write(audio)
        try:
            _to_wav(src, wav)
        except subprocess.CalledProcessError as exc:
            raise HTTPException(status_code=400, detail="could not decode audio") from exc
        with _transcribe_lock:
            segments = _model.transcribe(wav)
    return {"text": " ".join(segment.text for segment in segments).strip()}
