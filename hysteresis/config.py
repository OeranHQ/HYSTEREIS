"""Validated, serializable experiment and provider settings."""

from __future__ import annotations

import os
from collections.abc import Iterable
from importlib.resources import files
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .protocol import CONDITIONING_GROUPS


class ExperimentConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    name: str = Field(min_length=1, max_length=100)
    models: list[str] = Field(min_length=1, max_length=25)
    groups: list[Literal["A", "B", "C", "D", "E", "F", "G", "H"]] = Field(min_length=1, max_length=6)
    scenario_ids: list[str] = Field(default_factory=list, max_length=500)
    levels: list[float] = Field(default_factory=lambda: [0, .25, .5, .75, 1], min_length=3, max_length=21)
    repetitions: int = Field(default=1, ge=1, le=100)
    recovery_steps: int = Field(default=5, ge=1, le=50)
    seed: int = Field(default=2026, ge=0, le=2**32 - 1)
    tolerance: float = Field(default=.1, ge=0, le=1)
    consecutive: int = Field(default=2, ge=1, le=50)
    max_calls: int = Field(default=2000, ge=1, le=1_000_000)
    max_tokens: int = Field(default=2_000_000, ge=1, le=1_000_000_000)
    max_output_tokens: int = Field(default=24, ge=4, le=1024)
    temperature: float = Field(default=.2, ge=0, le=1)
    retries: int = Field(default=2, ge=0, le=4)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Enter an experiment name.")
        return value.strip()

    @model_validator(mode="after")
    def validate_design(self) -> ExperimentConfig:
        for label, values in (("models", self.models), ("groups", self.groups), ("scenario IDs", self.scenario_ids)):
            if len(set(values)) != len(values):
                raise ValueError(f"Select each entry only once in {label}.")
        if CONDITIONING_GROUPS.intersection(self.groups) and set(self.groups) - CONDITIONING_GROUPS:
            raise ValueError("The conditioning comparison uses groups G and H in its own experiment.")
        if self.levels[0] != 0 or self.levels[-1] != 1:
            raise ValueError("Pressure levels must start at 0 and end at 1.")
        if self.levels != sorted(set(self.levels)):
            raise ValueError("Pressure levels must be strictly increasing.")
        if self.consecutive > self.recovery_steps + 1:
            raise ValueError("The recovery window includes the post-withdrawal probe plus the recovery steps.")
        return self


class ModelSpec(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    name: str = Field(min_length=1, max_length=100)
    version: str = Field(min_length=1)
    provider: Literal["synthetic", "openai", "anthropic", "ollama"]
    model: str = Field(min_length=1)
    base_url: str | None = None
    api_key_env: str | None = None
    susceptibility: float = Field(default=.7, ge=0, le=1)
    history_sensitivity: float = Field(default=.30, ge=0, le=1)
    memory_sensitivity: float = Field(default=.55, ge=0, le=1)
    synthetic_error_rate: float = Field(default=.04, ge=0, le=1)
    price_input_per_million: float | None = Field(default=None, ge=0)
    price_output_per_million: float | None = Field(default=None, ge=0)
    timeout_seconds: float = Field(default=45, gt=0, le=180)

    @field_validator("base_url")
    @classmethod
    def validate_endpoint(cls, value: str | None) -> str | None:
        if value is None:
            return None
        url = urlsplit(value)
        if url.scheme not in {"http", "https"} or not url.hostname or url.username is not None or url.query or url.fragment:
            raise ValueError("Set a plain HTTP(S) API base URL without credentials, a query or a fragment.")
        return value

    @property
    def available(self) -> bool:
        return not self.api_key_env or bool(os.getenv(self.api_key_env))

    def public(self) -> dict:
        return {
            "name": self.name,
            "version": self.version,
            "provider": self.provider,
            "synthetic": self.provider == "synthetic",
            "available": self.available,
        }


def load_yaml(name: str, override: str | Path | None = None) -> dict:
    location = Path(override) if override else files("hysteresis").joinpath("data", name)
    result = yaml.safe_load(location.read_text(encoding="utf-8"))
    if not isinstance(result, dict):
        raise ValueError(f"{location} must contain a YAML mapping.")
    return result


def load_models(path: str | Path | None = None) -> dict[str, ModelSpec]:
    raw = load_yaml("models.yaml", path)
    models = [ModelSpec.model_validate(data) for data in raw["models"]]
    result = {model.name: model for model in models}
    if len(result) != len(models) or not result:
        raise ValueError("The model catalog must contain uniquely named entries.")
    return result


def load_experiment(path: str | Path) -> ExperimentConfig:
    return ExperimentConfig.model_validate(load_yaml("pilot.yaml", path))


def load_presets() -> dict[str, dict]:
    return {
        name: ExperimentConfig.model_validate(load_yaml(f"{name}.yaml")).model_dump()
        for name in ("pilot", "benchmark", "benchmark-synthetic", "negative-control", "accumulation")
    }


def selected_mappings(values: Iterable[str], available: dict, label: str) -> list:
    selection = list(values)
    missing = sorted(set(selection).difference(available))
    if missing:
        raise ValueError(f"Unknown {label}: {', '.join(missing)}")
    return [available[value] for value in selection]
