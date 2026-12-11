"""Shared FastAPI plumbing for RenkonOS sidecars.

Every sidecar speaks the same contract: bearer auth via the SIDECAR_TOKEN env
on its work endpoints, and an unauthenticated GET /health liveness probe.
Model-backed sidecars may expose a stricter readiness probe separately.
"""

from __future__ import annotations

import os

from fastapi import FastAPI, Header, HTTPException

SIDECAR_TOKEN = os.environ.get("SIDECAR_TOKEN", "")


def require_token(authorization: str | None = Header(default=None)) -> None:
    # An unset SIDECAR_TOKEN rejects everything rather than running open.
    expected = f"Bearer {SIDECAR_TOKEN}"
    if not SIDECAR_TOKEN or authorization != expected:
        raise HTTPException(status_code=401, detail="invalid or missing token")


def create_app(title: str) -> FastAPI:
    app = FastAPI(title=title)

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    return app
