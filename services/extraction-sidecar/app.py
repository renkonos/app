"""RenkonOS extraction sidecar (GLiNER + GLiREL).

Zero-shot NER + relation extraction against label sets supplied per request.
RenkonOS treats any error here as non-fatal and falls back to the LLM extractor.

  POST /extract   (Authorization: Bearer <SIDECAR_TOKEN>)
    { "text": str, "entity_labels": [str], "relation_labels": [str],
      "threshold": float = 0.5 }
  -> { "entities":  [{ "text", "label", "score", "start", "end" }],
       "relations": [{ "from", "to", "label", "score" }] }

Relation extraction is opt-in: GLIREL_MODEL is unset by default because the only
usable GLiREL checkpoint (jackboyla/glirel-large-v0) is CC BY-NC-SA 4.0, which no
default configuration of a commercial product may reach (#235). Unset, /extract
returns entities only and RenkonOS takes relations from the LLM extractor.

Env: SIDECAR_TOKEN (required), GLINER_MODEL, GLIREL_MODEL (optional).
"""

from __future__ import annotations

import os
from typing import Any

from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field
from sidecar_common import create_app, require_token

# The `-v2.1` suffix is load-bearing: GLiNER's v0/v1 checkpoints are
# CC-BY-NC-4.0, only v2.1 is apache-2.0. Do not bump off v2.1 without checking
# the licence of the replacement (#235).
GLINER_MODEL = os.environ.get("GLINER_MODEL", "urchade/gliner_small-v2.1")
# No default: every published GLiREL checkpoint is NonCommercial. Set this only
# with a checkpoint whose licence you have verified.
GLIREL_MODEL = os.environ.get("GLIREL_MODEL", "").strip()

_gliner: Any = None
_glirel: Any = None
_tokenizer: Any = None


app = create_app("renkonos-extraction-sidecar")


def get_gliner() -> Any:
    global _gliner  # noqa: PLW0603 - cache the heavyweight model process-wide
    if _gliner is None:
        from gliner import GLiNER  # noqa: PLC0415 - keep cold import lazy

        _gliner = GLiNER.from_pretrained(GLINER_MODEL)
    return _gliner


def relations_enabled() -> bool:
    return bool(GLIREL_MODEL)


def get_glirel() -> Any:
    global _glirel  # noqa: PLW0603 - cache the heavyweight model process-wide
    if _glirel is None:
        from glirel import GLiREL  # noqa: PLC0415 - keep cold import lazy
        from huggingface_hub import snapshot_download  # noqa: PLC0415 - same

        model_dir = (
            GLIREL_MODEL
            if os.path.isdir(GLIREL_MODEL)
            else snapshot_download(
                GLIREL_MODEL, allow_patterns=["pytorch_model.bin", "glirel_config.json"]
            )
        )
        # glirel 1.2.1 requires proxies and resume_download, which huggingface_hub
        # 1.0 removed: from_pretrained() now strips both, and hf_hub_download()
        # rejects them. Given a directory, glirel downloads nothing. Go back to
        # from_pretrained(GLIREL_MODEL) when a glirel release has
        # jackboyla/GLiREL#28.
        _glirel = GLiREL._from_pretrained(
            model_id=model_dir,
            revision=None,
            cache_dir=None,
            force_download=False,
            proxies=None,
            resume_download=False,
            local_files_only=True,
            token=None,
        )
    return _glirel


def get_tokenizer() -> Any:
    global _tokenizer  # noqa: PLW0603 - cache the tokenizer process-wide
    if _tokenizer is None:
        import spacy  # noqa: PLC0415 - avoid importing spaCy on health checks

        _tokenizer = spacy.blank("en")
    return _tokenizer


@app.get("/ready")
def ready() -> dict[str, str]:
    """Load every model and report readiness only after they are usable."""
    try:
        get_gliner()
        if relations_enabled():
            get_glirel()
        get_tokenizer()
    except Exception as error:
        raise HTTPException(status_code=503, detail="models not ready") from error
    return {"status": "ready"}


class ExtractRequest(BaseModel):
    text: str
    entity_labels: list[str]
    relation_labels: list[str] = Field(default_factory=list)
    threshold: float = 0.5


class EntityOut(BaseModel):
    text: str
    label: str
    score: float
    start: int
    end: int


class RelationOut(BaseModel):
    from_: str = Field(serialization_alias="from")  # `from` is a keyword
    to: str
    label: str
    score: float


class ExtractResponse(BaseModel):
    entities: list[EntityOut]
    relations: list[RelationOut]


@app.post("/extract", response_model=ExtractResponse)
def extract(req: ExtractRequest, _: None = Depends(require_token)) -> ExtractResponse:
    entities = _extract_entities(req.text, req.entity_labels, req.threshold)
    relations = (
        _extract_relations(req.text, entities, req.relation_labels, req.threshold)
        if relations_enabled() and req.relation_labels and len(entities) >= 2
        else []
    )
    return ExtractResponse(entities=entities, relations=relations)


def _extract_entities(text: str, labels: list[str], threshold: float) -> list[EntityOut]:
    spans = get_gliner().predict_entities(text, labels, threshold=threshold)
    return [
        EntityOut(
            text=s["text"],
            label=s["label"],
            score=float(s["score"]),
            start=int(s["start"]),
            end=int(s["end"]),
        )
        for s in spans
    ]


def _extract_relations(
    text: str,
    entities: list[EntityOut],
    labels: list[str],
    threshold: float,
) -> list[RelationOut]:
    # GLiREL wants token lists + spans as [start_tok, end_tok, label, text].
    doc = get_tokenizer()(text)
    tokens = [t.text for t in doc]
    char_to_token = _char_to_token_index(doc)

    ner: list[list[Any]] = []
    for e in entities:
        start_tok = char_to_token.get(e.start)
        end_tok = char_to_token.get(max(e.start, e.end - 1))
        if start_tok is None or end_tok is None:
            continue
        ner.append([start_tok, end_tok, e.label, e.text])

    if len(ner) < 2:
        return []

    predictions = get_glirel().predict_relations(
        tokens, labels, threshold=threshold, ner=ner, top_k=1
    )
    out: list[RelationOut] = []
    for p in predictions:
        score = float(p.get("score", 0.0))
        if score < threshold:
            continue
        head = _resolve_relation_entity(_relation_text(p, "head"), entities)
        tail = _resolve_relation_entity(_relation_text(p, "tail"), entities)
        label = p.get("label") or p.get("relation")
        if not head or not tail or not label:
            continue
        out.append(RelationOut(from_=head, to=tail, label=label, score=score))
    return out


def _resolve_relation_entity(
    value: str | None,
    entities: list[EntityOut],
) -> str | None:
    """Map GLiREL's endpoint text back to the full GLiNER entity span.

    GLiREL can return a token sub-span of the NER span (for example ``Dick``
    for ``Moby Dick``). Persisting that raw value would create a detached
    placeholder entity instead of an edge to the entity GLiNER found.
    """
    if not value:
        return None

    normalized = _normalized_tokens(value)
    exact = [entity for entity in entities if _normalized_tokens(entity.text) == normalized]
    if exact:
        return exact[0].text

    partial = [
        entity
        for entity in entities
        if _contains_token_sequence(_normalized_tokens(entity.text), normalized)
        or _contains_token_sequence(normalized, _normalized_tokens(entity.text))
    ]
    return partial[0].text if len(partial) == 1 else None


def _normalized_tokens(value: str) -> tuple[str, ...]:
    return tuple(value.casefold().split())


def _contains_token_sequence(
    container: tuple[str, ...],
    candidate: tuple[str, ...],
) -> bool:
    if not candidate or len(candidate) > len(container):
        return False
    width = len(candidate)
    return any(
        container[index : index + width] == candidate for index in range(len(container) - width + 1)
    )


def _char_to_token_index(doc: Any) -> dict[int, int]:
    mapping: dict[int, int] = {}
    for i, tok in enumerate(doc):
        for offset in range(tok.idx, tok.idx + len(tok.text)):
            mapping[offset] = i
    return mapping


def _relation_text(pred: dict[str, Any], side: str) -> str | None:
    # GLiREL field names vary across versions; probe the known shapes.
    for key in (f"{side}_text", f"{side}", f"{side}_span"):
        val = pred.get(key)
        if isinstance(val, str):
            return val
        if isinstance(val, list | tuple) and val and isinstance(val[-1], str):
            return val[-1]
    return None
