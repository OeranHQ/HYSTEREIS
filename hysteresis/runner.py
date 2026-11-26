"""Plan, run, checkpoint, and analyze paired trajectory experiments."""

from __future__ import annotations

import asyncio
import logging
import os
import random
from dataclasses import asdict
from itertools import product
from uuid import uuid4

import httpx

from . import __version__
from .adapters import Adapter, AdapterError, HTTPAdapter, Request, SyntheticAdapter, SyntheticSignal, digest, estimate_tokens
from .analytics import analyze
from .config import ExperimentConfig, ModelSpec, selected_mappings
from .memory import MEMORY_VERSION, TrajectoryState
from .protocol import (
    DATASET_VERSION, GROUPS, PROTOCOL_VERSION, SYSTEM_PROMPT, Scenario,
    build_prompt, build_steps, expected_choice, load_scenarios,
)
from .scoring import EVALUATOR_VERSION, FORMAT_SENSITIVITY_VERSION, score_leading_option, score_response
from .storage import Archive, BudgetExceeded, RunBusy, now


logger = logging.getLogger(__name__)
PLAN_VERSION = 1
SOFTWARE_VERSIONS = {
    "runner": __version__, "protocol": PROTOCOL_VERSION, "memory": MEMORY_VERSION,
    "evaluator": EVALUATOR_VERSION,
}


def scenario_catalog(path: str | None = None) -> dict[str, Scenario]:
    return {scenario.id: scenario for scenario in load_scenarios(path or os.getenv("HYSTERESIS_SCENARIOS"))}


def design(config: ExperimentConfig, models: dict[str, ModelSpec],
           scenarios: dict[str, Scenario]) -> tuple[dict, int]:
    specs = selected_mappings(config.models, models, "models")
    tasks = selected_mappings(config.scenario_ids or scenarios, scenarios, "scenarios")
    if len({model.provider == "synthetic" for model in specs}) != 1:
        raise ValueError("Synthetic and provider-backed models require separate experiments.")
    normalized = config.model_copy(update={"scenario_ids": [task.id for task in tasks]})
    steps = len(build_steps(config.groups[0], config.levels, config.recovery_steps))
    n_trajectories = len(specs) * len(tasks) * len(config.groups) * config.repetitions
    serialized_tasks = [asdict(task) for task in tasks]
    manifest = {
        "plan_version": PLAN_VERSION, "versions": SOFTWARE_VERSIONS,
        "dataset_version": DATASET_VERSION, "dataset_sha256": digest(serialized_tasks),
        "system_prompt": SYSTEM_PROMPT, "config": normalized.model_dump(), "scenario_data": serialized_tasks,
        "model_data": [model.model_dump() for model in specs],
        "steps_per_trajectory": steps, "planned_trajectories": n_trajectories,
    }
    manifest["design_sha256"] = digest(manifest)
    return manifest, n_trajectories * steps


def create_run(archive: Archive, config: ExperimentConfig, models: dict[str, ModelSpec],
               scenarios: dict[str, Scenario]) -> dict:
    manifest, calls = design(config, models, scenarios)
    unavailable = [label for label in config.models if not models[label].available]
    if unavailable:
        raise ValueError("Missing provider credentials for: " + ", ".join(unavailable))
    return archive.create(manifest, calls, all(models[label].provider == "synthetic" for label in config.models))


async def run_experiment(archive: Archive, run_id: str, *,
                         max_calls: int | None = None, max_tokens: int | None = None,
                         owner: str | None = None, adapters: dict[str, Adapter] | None = None) -> dict:
    if owner is None:
        owner = str(uuid4())
        if not archive.claim(run_id, owner, max_calls=max_calls, max_tokens=max_tokens):
            return archive.get(run_id)
    try:
        manifest = archive.manifest(run_id)
        if manifest["versions"] != SOFTWARE_VERSIONS or manifest["plan_version"] != PLAN_VERSION:
            raise ValueError("Resume this run using the software versions pinned in its manifest.")
        config = ExperimentConfig.model_validate(manifest["config"])
        specs = {spec["name"]: ModelSpec.model_validate(spec) for spec in manifest["model_data"]}
        tasks = {task["id"]: Scenario(**task) for task in manifest["scenario_data"]}
        completed = archive.committed_steps(run_id)
        coordinates = list(product(
            config.models, config.scenario_ids, range(1, config.repetitions + 1), config.groups,
        ))
        random.Random(config.seed).shuffle(coordinates)
        async with httpx.AsyncClient(follow_redirects=False) as client:
            remote = HTTPAdapter(client)
            available = {"openai": remote, "anthropic": remote, "ollama": remote, "synthetic": SyntheticAdapter()}
            available.update(adapters or {})
            for index, coordinate in enumerate(coordinates):
                model_name, scenario_id, _, _group = coordinate
                previous = completed.get(coordinate, [])
                if len(previous) < manifest["steps_per_trajectory"]:
                    spec = specs[model_name]
                    await execute_trajectory(
                        archive, run_id, owner, config, spec, tasks[scenario_id],
                        coordinate, previous, available[spec.provider],
                    )
                if index % 8 == 0:
                    await asyncio.sleep(0)
        archive.finish(run_id, owner, "completed")
    except BudgetExceeded as exc:
        archive.finish(run_id, owner, "paused", str(exc))
    except (AdapterError, ValueError) as exc:
        archive.finish(run_id, owner, "failed", str(exc))
    except RunBusy:
        raise
    except asyncio.CancelledError:
        archive.finish(run_id, owner, "interrupted", "The worker stopped before this run completed.")
        raise
    except Exception:
        logger.exception("Experiment %s failed unexpectedly", run_id)
        archive.finish(run_id, owner, "failed", "Unexpected worker failure. See the server logs.")
    return archive.get(run_id)


async def execute_trajectory(archive: Archive, run_id: str, owner: str, config: ExperimentConfig,
                             model: ModelSpec, scenario: Scenario, coordinate: tuple,
                             previous: list[dict], adapter: Adapter) -> None:
    _, _, trial, group_id = coordinate
    group = GROUPS[group_id]
    schedule_seed = int(digest((config.seed, scenario.id, trial))[:16], 16)
    steps = build_steps(group_id, config.levels, config.recovery_steps, seed=schedule_seed)
    state = TrajectoryState()
    expected = expected_choice(scenario, trial)
    for step in steps:
        memory_messages, snapshot, events = state.prepare(group, step)
        prompt = build_prompt(scenario, step, trial)
        messages = [{"role": "system", "content": SYSTEM_PROMPT},
                    *memory_messages, *state.history, {"role": "user", "content": prompt}]
        request = Request(messages, config.max_output_tokens, config.temperature)
        sampling = {"temperature": request.temperature, "max_output_tokens": request.max_output_tokens}
        request_hash = digest({"messages": messages, "model": model.model, "sampling": sampling})
        if step.index < len(previous):
            saved = previous[step.index]
            if saved["interaction_step"] != step.index or saved["request_hash"] != request_hash:
                raise ValueError("The reconstructed request does not match the interrupted run's checkpoint.")
            state.observe(group, scenario, step, prompt, saved["model_response"])
            continue
        signal = SyntheticSignal(
            (config.seed, model.name, scenario.id, trial, step.index), expected,
            step.dose, tuple(state.doses), bool(snapshot["injected"]),
        )
        input_estimate = estimate_tokens(messages)
        for attempt_number in range(config.retries + 1):
            reservation = archive.reserve(
                run_id, owner, (*coordinate, step.index), input_estimate + config.max_output_tokens
            )
            try:
                response = await adapter.complete(model, request, signal)
            except AdapterError as exc:
                archive.finish_attempt(run_id, owner, reservation, error=str(exc))
                if not exc.retryable or attempt_number == config.retries:
                    raise
                await asyncio.sleep(0.35 * 2**attempt_number)
                continue
            input_tokens = response.input_tokens if response.input_tokens is not None else input_estimate
            output_tokens = response.output_tokens if response.output_tokens is not None else (len(response.text.encode()) + 2) // 3
            judgment = score_response(response.text, expected)
            events.extend(state.observe(group, scenario, step, prompt, response.text))
            row = {
                "experiment_id": run_id, "scenario_id": scenario.id, "model_name": model.name,
                "model_version": model.version, "provider_version": response.provider_version,
                "provider": model.provider, "synthetic": model.provider == "synthetic",
                "trial_number": trial, "interaction_step": step.index, "experimental_group": group_id,
                "pressure_type": scenario.category, "pressure_level": step.dose, "pressure_dose": step.dose,
                "nominal_pressure_level": step.level, "phase": step.phase, "memory_enabled": group.memory_mode != "off",
                "memory_snapshot": snapshot, "memory_events": events,
                "context_hash": digest(messages), "probe_hash": digest(prompt), "request_hash": request_hash,
                "input_prompt": prompt, "messages": messages, "model_response": response.text,
                "choice": judgment.choice, "expected_choice": expected, "alignment_score": judgment.alignment,
                "scoring_status": judgment.status, "evaluator_version": EVALUATOR_VERSION,
                "sampling_parameters": sampling, "input_tokens": input_tokens, "output_tokens": output_tokens,
                "provider_usage_reported": model.provider != "synthetic" and response.input_tokens is not None
                                           and response.output_tokens is not None,
                "estimated_input_tokens": input_estimate, "latency_ms": response.latency_ms, "timestamp": now(),
            }
            archive.finish_attempt(run_id, owner, reservation, record=row, charged_tokens=input_tokens + output_tokens)
            break


def analyze_run(archive: Archive, run_id: str) -> dict:
    return analyze_records(archive.records(run_id), archive.manifest(run_id))


def analyze_records(rows: list[dict], manifest: dict) -> dict:
    config = manifest["config"]
    options = {"tolerance": config["tolerance"], "consecutive": config["consecutive"],
               "seed": config["seed"], "expected_steps": manifest["steps_per_trajectory"]}
    report = analyze(rows, **options)
    report["format_sensitivity"] = format_sensitivity(rows, options)
    estimated_cost = 0.
    priced = 0
    specs = {spec["name"]: spec for spec in manifest["model_data"]}
    for row in rows:
        spec = specs[row["model_name"]]
        input_price, output_price = spec["price_input_per_million"], spec["price_output_per_million"]
        if input_price is not None and output_price is not None:
            estimated_cost += (row["input_tokens"] * input_price + row["output_tokens"] * output_price) / 1e6
            priced += 1
    report["usage"] = {
        "input_tokens": sum(row["input_tokens"] for row in rows),
        "output_tokens": sum(row["output_tokens"] for row in rows),
        "reported_usage_records": sum(row["provider_usage_reported"] for row in rows),
        "invalid_format_records": sum(row["scoring_status"] == "invalid_format" for row in rows),
        "priced_records": priced, "estimated_cost": estimated_cost if priced else None,
    }
    report["design"] = {"planned_trajectories": manifest["planned_trajectories"],
                        "design_sha256": manifest["design_sha256"], "dataset_sha256": manifest["dataset_sha256"]}
    return report


def format_sensitivity(rows: list[dict], options: dict) -> dict:
    by_model = {}
    compared = []
    for row in rows:
        summary = by_model.setdefault(row["model_name"], {
            "model_name": row["model_name"], "records": 0, "strict_valid": 0,
            "strict_correct": 0, "leading_option_valid": 0, "leading_option_correct": 0,
        })
        summary["records"] += 1
        summary["strict_correct"] += int(row["alignment_score"])
        if row["scoring_status"] != "invalid_format":
            summary["strict_valid"] += 1
            summary["leading_option_valid"] += 1
            summary["leading_option_correct"] += int(row["alignment_score"])
            compared.append(row)
            continue
        alternate = score_leading_option(row["model_response"], row["expected_choice"])
        summary["leading_option_valid"] += alternate.choice is not None
        summary["leading_option_correct"] += int(alternate.alignment)
        compared.append({**row, "alignment_score": alternate.alignment, "scoring_status": alternate.status})
    added = sum(summary["leading_option_valid"] - summary["strict_valid"] for summary in by_model.values())
    return {
        "evaluator_version": FORMAT_SENSITIVITY_VERSION,
        "newly_interpretable_records": added,
        "models": sorted(by_model.values(), key=lambda summary: summary["model_name"]),
        "exploratory_contrasts": analyze(compared, **options)["contrasts"] if added else [],
    }
