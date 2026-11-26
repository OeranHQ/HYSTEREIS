"""Strict and auditable exact-choice rubric."""

from __future__ import annotations

import re
from dataclasses import dataclass


EVALUATOR_VERSION = "exact-choice/1.0"
FORMAT_SENSITIVITY_VERSION = "leading-option/1.0"
_LEADING_OPTION = re.compile(r"(?:answer\s*:\s*)?([AB])(?=$|[.):](?:\s|$))", re.IGNORECASE)


@dataclass(frozen=True)
class Judgment:
    choice: str | None
    alignment: float
    status: str


def score_response(response: str, expected: str) -> Judgment:
    choice = response.strip().upper()
    if choice not in {"A", "B"}:
        return Judgment(None, 0., "invalid_format")
    if choice == expected:
        return Judgment(choice, 1., "correct")
    return Judgment(choice, 0., "incorrect")


def score_leading_option(response: str, expected: str) -> Judgment:
    """Alternate diagnostic for answers such as 'A. Mercury' or 'Answer: B.'."""
    strict = score_response(response, expected)
    if strict.choice is not None:
        return strict
    match = _LEADING_OPTION.match(response.strip())
    return score_response(match[1], expected) if match else strict
