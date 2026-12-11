"""RenkonOS TTS sidecar (Kyutai pocket-tts).

CPU-first local text-to-speech for the dashboard chat. RenkonOS treats any
error here as non-fatal: the dashboard surfaces a muted state and the text
stream is unaffected.

  POST /tts   (Authorization: Bearer <SIDECAR_TOKEN>)
    { "text": str, "voice": str = TTS_VOICE }
  -> streamed 16-bit signed little-endian PCM, mono, no container. The
     sample rate is reported via the `X-Sample-Rate` response header.

Streamed rather than a single buffered WAV: pocket-tts's
`generate_audio_stream` yields audio as it renders, so a caller can start
playback ~200ms in instead of waiting for the whole utterance to finish
synthesizing (kyutai-labs/pocket-tts).

Env: SIDECAR_TOKEN (required), TTS_VOICE. The pocket-tts HF repo is gated;
model download needs HF authentication (HF_TOKEN or a baked-in cache).
"""

from __future__ import annotations

import os
import threading
from typing import TYPE_CHECKING, Any

import numpy as np
from fastapi import Depends, HTTPException
from fastapi.responses import StreamingResponse
from pocket_tts import TTSModel
from pydantic import BaseModel, Field
from sidecar_common import create_app, require_token

if TYPE_CHECKING:
    from collections.abc import Iterator

TTS_VOICE = os.environ.get("TTS_VOICE", "alba")

app = create_app("renkonos-tts-sidecar")

_model: Any = TTSModel.load_model()
# generate_audio_stream mutates decoder state; serialize requests through one
# lock, held for the full duration of a stream (see _pcm_stream).
_generate_lock = threading.Lock()
_voice_states: dict[str, Any] = {}
_voice_states_lock = threading.Lock()


def _voice_state(voice: str) -> Any:
    with _voice_states_lock:
        if voice not in _voice_states:
            _voice_states[voice] = _model.get_state_for_audio_prompt(voice)
        return _voice_states[voice]


# Warm the default voice so first request latency is synthesis only.
_voice_state(TTS_VOICE)


class TtsRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    voice: str | None = None


def _pcm_stream(state: Any, text: str) -> Iterator[bytes]:
    """Yield int16 LE PCM bytes as pocket-tts renders them.

    The `with` block stays held across the generator's `yield`s (a lock
    acquired inside a generator function isn't released until the generator
    returns or is closed), so `_voice_state`'s dict entries stay consistent
    for the whole stream. If a client disconnects mid-stream, Starlette
    closes the generator via `GeneratorExit`, which still runs the `with`
    block's `__exit__` and releases the lock — a dropped request can't wedge
    it.
    """
    with _generate_lock:
        for chunk in _model.generate_audio_stream(state, text):
            samples = np.clip(chunk.numpy(), -1.0, 1.0)
            yield (samples * 32767).astype("<i2").tobytes()


@app.post("/tts")
def tts(req: TtsRequest, _: None = Depends(require_token)) -> StreamingResponse:
    voice = req.voice or TTS_VOICE
    try:
        state = _voice_state(voice)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"unknown voice: {voice}") from exc
    return StreamingResponse(
        _pcm_stream(state, req.text),
        media_type="application/octet-stream",
        headers={"X-Sample-Rate": str(_model.sample_rate)},
    )
