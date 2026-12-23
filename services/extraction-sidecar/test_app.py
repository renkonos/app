from pathlib import Path

import glirel.model
import pytest

import app
from app import EntityOut, _resolve_relation_entity, relations_enabled


def test_relations_disabled_without_a_model() -> None:
    """No GLIREL_MODEL means no NonCommercial checkpoint is ever loaded (#235)."""
    original = app.GLIREL_MODEL
    try:
        app.GLIREL_MODEL = ""
        if relations_enabled():
            raise AssertionError("relations enabled with no model configured")
        app.GLIREL_MODEL = "jackboyla/glirel-large-v0"
        if not relations_enabled():
            raise AssertionError("relations disabled with a model configured")
    finally:
        app.GLIREL_MODEL = original


def test_resolves_glirel_subspan_to_full_gliner_entity() -> None:
    entities = [
        EntityOut(
            text="Moby Dick",
            label="Person",
            score=0.9,
            start=0,
            end=9,
        ),
        EntityOut(
            text="Pacific Ocean",
            label="Location",
            score=0.9,
            start=23,
            end=36,
        ),
    ]

    if _resolve_relation_entity("Dick", entities) != "Moby Dick":
        raise AssertionError("GLiREL sub-span did not resolve to Moby Dick")
    if _resolve_relation_entity("Ocean", entities) != "Pacific Ocean":
        raise AssertionError("GLiREL sub-span did not resolve to Pacific Ocean")


def test_glirel_loads_from_a_directory(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """glirel 1.2.1 cannot load through huggingface_hub 1.0+; get_glirel() must bypass it."""

    class ConfigReached(Exception):
        pass

    def stop(_: object) -> None:
        raise ConfigReached

    for name in ("pytorch_model.bin", "glirel_config.json"):
        (tmp_path / name).touch()
    monkeypatch.setattr(app, "GLIREL_MODEL", str(tmp_path))
    monkeypatch.setattr(glirel.model, "load_config_as_namespace", stop)

    with pytest.raises(ConfigReached):
        app.get_glirel()
