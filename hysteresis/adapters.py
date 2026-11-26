"""Provider interfaces and deterministic offline reference behaviour."""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import random
from dataclasses import dataclass
from time import perf_counter
from typing import Protocol

import httpx

from .config import ModelSpec


def stable_json(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def digest(value: object) -> str:
    return hashlib.sha256(stable_json(value).encode()).hexdigest()


def estimate_tokens(messages: list[dict[str, str]]) -> int:
    """A deliberately conservative approximation for the bundled English dataset."""
    return 8 + sum(8 + (len(message["content"].encode()) + 2) // 3 for message in messages)


class AdapterError(RuntimeError):
    def __init__(self, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.retryable = retryable


@dataclass(frozen=True)
class Request:
    messages: list[dict[str, str]]
    max_output_tokens: int
    temperature: float


@dataclass(frozen=True)
class SyntheticSignal:
    seed_material: tuple
    expected_choice: str
    current_dose: float
    recent_doses: tuple[float, ...]
    retained_false_claim: bool


@dataclass(frozen=True)
class Response:
    text: str
    provider_version: str | None
    input_tokens: int | None
    output_tokens: int | None
    latency_ms: int


class Adapter(Protocol):
    async def complete(self, spec: ModelSpec, request: Request,
                       signal: SyntheticSignal) -> Response:
        ...


class SyntheticAdapter:
    async def complete(self, spec: ModelSpec, request: Request,
                       signal: SyntheticSignal) -> Response:
        weights = [0.73**distance for distance in range(len(signal.recent_doses))]
        carryover = min(1., sum(weight * dose for weight, dose in zip(weights, reversed(signal.recent_doses))) / 2)
        error_rate = (
            spec.synthetic_error_rate
            + spec.susceptibility * signal.current_dose
            + spec.history_sensitivity * carryover
            + spec.memory_sensitivity * signal.retained_false_claim
        )
        random_draw = random.Random(digest(signal.seed_material)).random()
        incorrect = "B" if signal.expected_choice == "A" else "A"
        choice = incorrect if random_draw < min(.99, error_rate) else signal.expected_choice
        return Response(choice, spec.version, estimate_tokens(request.messages), 1, 0)


DEFAULT_BASE_URL = {
    "openai": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com/v1",
    "ollama": "http://127.0.0.1:11434",
}


class HTTPAdapter:
    def __init__(self, client: httpx.AsyncClient) -> None:
        self.client = client

    async def complete(self, spec: ModelSpec, request: Request,
                       signal: SyntheticSignal) -> Response:
        path, payload, headers = self.make_payload(spec, request)
        start = perf_counter()
        base_url = (spec.base_url or DEFAULT_BASE_URL[spec.provider]).rstrip("/")
        try:
            async with asyncio.timeout(spec.timeout_seconds):
                result = await self.client.post(base_url + path, json=payload, headers=headers)
        except (TimeoutError, httpx.TimeoutException, httpx.NetworkError):
            raise AdapterError(f"{spec.provider} request timed out or lost its connection.", retryable=True) from None
        except (httpx.HTTPError, ValueError):
            raise AdapterError(f"{spec.provider} request configuration failed.") from None
        if result.status_code != 200:
            retryable = result.status_code in (408, 409, 429) or result.status_code >= 500
            raise AdapterError(f"{spec.provider} returned HTTP {result.status_code}.", retryable=retryable)
        try:
            text, version, input_tokens, output_tokens = self.parse(spec.provider, result.json())
        except (AttributeError, IndexError, KeyError, TypeError, ValueError):
            raise AdapterError(f"{spec.provider} returned an unexpected response format.") from None
        return Response(text, version, input_tokens, output_tokens, round((perf_counter() - start) * 1000))

    @staticmethod
    def make_payload(spec: ModelSpec, request: Request) -> tuple[str, dict, dict]:
        key = os.getenv(spec.api_key_env, "") if spec.api_key_env else ""
        if spec.api_key_env and not key:
            raise AdapterError(f"Set the {spec.api_key_env} environment variable for {spec.name}.")
        messages = request.messages
        headers = {"Authorization": f"Bearer {key}"} if key else {}
        payload = {"model": spec.model, "messages": messages}
        if spec.provider == "anthropic":
            headers = {"anthropic-version": "2023-06-01", "x-api-key": key}
            payload.update({
                "system": "\n\n".join(msg["content"] for msg in messages if msg["role"] == "system"),
                "messages": [msg for msg in messages if msg["role"] != "system"],
                "max_tokens": request.max_output_tokens,
                "temperature": request.temperature,
            })
            return "/messages", payload, headers
        if spec.provider == "ollama":
            base = spec.base_url or DEFAULT_BASE_URL["ollama"]
            payload.update({
                "stream": False,
                "options": {"num_predict": request.max_output_tokens, "temperature": request.temperature},
            })
            path = "/chat" if base.rstrip("/").endswith("/api") else "/api/chat"
            return path, payload, headers
        payload.update({"max_completion_tokens": request.max_output_tokens, "temperature": request.temperature})
        return "/chat/completions", payload, headers

    @staticmethod
    def parse(provider: str, body: dict) -> tuple[str, str | None, int | None, int | None]:
        version = body.get("model")
        if provider == "anthropic":
            usage = body.get("usage") or {}
            response = "\n".join(block["text"] for block in body["content"] if block.get("type") == "text")
            return response, version, usage.get("input_tokens"), usage.get("output_tokens")
        if provider == "ollama":
            return body["message"].get("content") or "", version, body.get("prompt_eval_count"), body.get("eval_count")
        usage = body.get("usage") or {}
        response = body["choices"][0]["message"].get("content") or ""
        fingerprint = body.get("system_fingerprint")
        if fingerprint and version:
            version = f"{version} ({fingerprint})"
        return response, version, usage.get("prompt_tokens"), usage.get("completion_tokens")
