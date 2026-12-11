"""RenkonOS entity-resolution sidecar (Splink / Fellegi-Sunter).

Stateless: RenkonOS POSTs workspace entities and Splink scores merge candidates
on an in-memory DuckDB backend. Fixed m/u priors — no training pass.

  POST /candidates   (Authorization: Bearer <SIDECAR_TOKEN>)
    { "entities": [{ "id", "name", "aliases": [str], "type" }, ...],
      "threshold": float = 0.7 }
  -> { "pairs": [{ "a_id", "b_id", "match_probability", "explanation" }, ...] }

The m/u priors are hand-tuned guesses; calibrate before flipping any default.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any, cast

import pandas as pd
from fastapi import Depends
from pydantic import BaseModel, Field
from sidecar_common import create_app, require_token
from splink import DuckDBAPI, Linker

app = create_app("renkonos-resolution-sidecar")

# Raw Splink settings dict (pinned m/u priors, no training). Names are
# pre-normalized to name_norm; aliases are DuckDB lists for list_intersect.
SETTINGS: dict[str, Any] = {
    "link_type": "dedupe_only",
    "unique_id_column_name": "id",
    "probability_two_random_records_match": 0.001,
    "blocking_rules_to_generate_predictions": [
        "l.type = r.type",
        "substr(l.name_norm, 1, 1) = substr(r.name_norm, 1, 1)",
    ],
    "comparisons": [
        {
            "output_column_name": "name",
            "comparison_levels": [
                {
                    "sql_condition": "name_norm_l IS NULL OR name_norm_r IS NULL",
                    "label_for_charts": "null",
                    "is_null_level": True,
                },
                {
                    "sql_condition": "name_norm_l = name_norm_r",
                    "label_for_charts": "exact",
                    "m_probability": 0.70,
                    "u_probability": 0.001,
                },
                {
                    "sql_condition": "jaro_winkler_similarity(name_norm_l, name_norm_r) >= 0.92",
                    "label_for_charts": "jw>=0.92",
                    "m_probability": 0.20,
                    "u_probability": 0.01,
                },
                {
                    "sql_condition": "jaro_winkler_similarity(name_norm_l, name_norm_r) >= 0.85",
                    "label_for_charts": "jw>=0.85",
                    "m_probability": 0.07,
                    "u_probability": 0.05,
                },
                {
                    "sql_condition": "ELSE",
                    "label_for_charts": "other",
                    "m_probability": 0.03,
                    "u_probability": 0.939,
                },
            ],
        },
        {
            "output_column_name": "type",
            "comparison_levels": [
                {
                    "sql_condition": "type_l IS NULL OR type_r IS NULL",
                    "label_for_charts": "null",
                    "is_null_level": True,
                },
                {
                    "sql_condition": "type_l = type_r",
                    "label_for_charts": "exact",
                    "m_probability": 0.95,
                    "u_probability": 0.30,
                },
                {
                    "sql_condition": "ELSE",
                    "label_for_charts": "different",
                    "m_probability": 0.05,
                    "u_probability": 0.70,
                },
            ],
        },
        {
            "output_column_name": "aliases",
            "comparison_levels": [
                {
                    "sql_condition": "aliases_l IS NULL OR aliases_r IS NULL OR len(aliases_l) = 0 OR len(aliases_r) = 0",
                    "label_for_charts": "null",
                    "is_null_level": True,
                },
                {
                    "sql_condition": "len(list_intersect(aliases_l, aliases_r)) > 0",
                    "label_for_charts": "shared",
                    "m_probability": 0.60,
                    "u_probability": 0.02,
                },
                {
                    "sql_condition": "ELSE",
                    "label_for_charts": "none",
                    "m_probability": 0.40,
                    "u_probability": 0.98,
                },
            ],
        },
    ],
    "retain_intermediate_calculation_columns": False,
}

# gamma index -> label, per comparison.
_LABELS: dict[str, dict[int, str]] = {
    c["output_column_name"]: {
        i: lvl["label_for_charts"] for i, lvl in enumerate(c["comparison_levels"])
    }
    for c in SETTINGS["comparisons"]
}
_UNINFORMATIVE = {"null", "other", "none", "different"}


class EntityIn(BaseModel):
    id: str
    name: str
    aliases: list[str] = Field(default_factory=list)
    type: str = "Unknown"


class ExtractRequest(BaseModel):
    entities: list[EntityIn]
    threshold: float = 0.7


class PairOut(BaseModel):
    a_id: str
    b_id: str
    match_probability: float
    explanation: str


class CandidatesResponse(BaseModel):
    pairs: list[PairOut]


@app.post("/candidates", response_model=CandidatesResponse)
def candidates(req: ExtractRequest, _: None = Depends(require_token)) -> CandidatesResponse:
    if len(req.entities) < 2:
        return CandidatesResponse(pairs=[])
    df = _to_dataframe(req.entities)
    rows = _predict_rows(df, req.threshold)
    return CandidatesResponse(pairs=_to_pairs(rows, req.threshold))


def _predict_rows(df: pd.DataFrame, threshold: float) -> list[dict[str, Any]]:
    # Splink's fluent API is only partially typed; treat as Any, normalize here.
    linker: Any = Linker(df, SETTINGS, db_api=DuckDBAPI())
    frame = linker.inference.predict(threshold_match_probability=threshold)
    return cast("list[dict[str, Any]]", frame.as_pandas_dataframe().to_dict("records"))


def _normalize(raw: str) -> str:
    """Mirror of RenkonOS `normalizeName`: lower, strip accents/punct/spaces."""
    lowered = unicodedata.normalize("NFKD", raw.lower()).strip()
    lowered = "".join(c for c in lowered if not unicodedata.combining(c))
    lowered = re.sub(r"^(the|a|an)\s+", "", lowered)
    lowered = re.sub(r"\.(com|net|org|io|ai|co|app|dev|me|gg|tech|cloud)$", "", lowered)
    return re.sub(r"[\s\-_.,/'\":!?()&]+", "", lowered)


def _to_dataframe(entities: list[EntityIn]) -> pd.DataFrame:
    return pd.DataFrame(
        {
            "id": [e.id for e in entities],
            "name_norm": [_normalize(e.name) for e in entities],
            "type": [e.type for e in entities],
            "aliases": [[_normalize(a) for a in e.aliases] for e in entities],
        }
    )


def _to_pairs(predictions: list[dict[str, Any]], threshold: float) -> list[PairOut]:
    out: list[PairOut] = []
    for row in predictions:
        prob = float(row.get("match_probability", 0.0))
        if prob < threshold:
            continue
        out.append(
            PairOut(
                a_id=str(row["id_l"]),
                b_id=str(row["id_r"]),
                match_probability=prob,
                explanation=_explain(row),
            )
        )
    return out


def _explain(row: dict[str, Any]) -> str:
    """Turn Splink's per-comparison gamma columns into a compact reason string."""
    parts: list[str] = []
    for comparison, labels in _LABELS.items():
        gamma = row.get(f"gamma_{comparison}")
        if gamma is None or gamma < 0:
            continue
        label = labels.get(int(gamma))
        if label and label not in _UNINFORMATIVE:
            parts.append(f"{comparison}: {label}")
    return "; ".join(parts) if parts else "probabilistic match"
