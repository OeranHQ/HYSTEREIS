"""Command line access to the full research workflow."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

from .config import load_experiment, load_models
from .review import create_packet, score_packet
from .runner import analyze_records, analyze_run, create_run, design, run_experiment, scenario_catalog
from .storage import Archive, ArchiveError, database_path


def print_json(value) -> None:
    print(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False))


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog="hysteresis", description="Run controlled behavioural recovery experiments.")
    root.add_argument("--db", default=database_path(), help="SQLite archive location")
    commands = root.add_subparsers(dest="command", required=True)

    for command, help_text in (("plan", "Validate and size an experiment without model calls"),
                               ("run", "Create an experiment and begin recording")):
        sub = commands.add_parser(command, help=help_text)
        sub.add_argument("config", type=Path)
        sub.add_argument("--models", help="Override the YAML provider catalog")
        sub.add_argument("--scenarios", help="Override the JSON scenario dataset")

    resume = commands.add_parser("resume", help="Continue an interrupted or budget-paused experiment")
    resume.add_argument("id")
    resume.add_argument("--max-calls", type=int)
    resume.add_argument("--max-tokens", type=int)

    commands.add_parser("list", help="List archived experiments")
    analysis = commands.add_parser("analyze", help="Calculate metrics for an archived or exported experiment")
    analysis.add_argument("id", nargs="?")
    analysis.add_argument("--from-json", type=Path)
    analysis.add_argument("--output", type=Path)
    export = commands.add_parser("export", help="Write CSV responses or a complete JSON data package")
    export.add_argument("id")
    export.add_argument("output", type=Path)
    export.add_argument("--format", choices=("csv", "json"))

    sample = commands.add_parser("review-sample", help="Prepare a blinded human ratings packet")
    sample.add_argument("id")
    sample.add_argument("output_dir", type=Path)
    sample.add_argument("--size", type=int, default=60)
    sample.add_argument("--seed", type=int, default=11)

    review = commands.add_parser("review-score", help="Compute agreement and inter-rater reliability")
    review.add_argument("private_key", type=Path)
    review.add_argument("ratings", type=Path, nargs="+")

    serve = commands.add_parser("serve", help="Start the FastAPI service and research dashboard")
    serve.add_argument("--host", default="127.0.0.1")
    serve.add_argument("--port", type=int, default=8000)
    return root


def write_report(value: dict, path: Path | None) -> None:
    if path is None:
        print_json(value)
    else:
        path.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def load_report(path: Path) -> dict:
    package = json.loads(path.read_text(encoding="utf-8"))
    return analyze_records(package["records"], package["manifest"])


def main() -> int:
    root = parser()
    args = root.parse_args()
    try:
        if args.command == "serve":
            import uvicorn

            os.environ["HYSTERESIS_DB"] = args.db
            uvicorn.run("hysteresis.api:app", host=args.host, port=args.port)
            return 0
        if args.command == "review-score":
            print_json(score_packet(args.private_key, args.ratings))
            return 0
        if args.command == "analyze":
            if bool(args.id) == bool(args.from_json):
                root.error("analyze requires either an experiment ID or --from-json.")
            if args.from_json:
                write_report(load_report(args.from_json), args.output)
                return 0
        if args.command in {"plan", "run"}:
            config = load_experiment(args.config)
            models = load_models(args.models or os.getenv("HYSTERESIS_MODELS"))
            scenarios = scenario_catalog(args.scenarios)
            if args.command == "plan":
                manifest, calls = design(config, models, scenarios)
                print_json({
                    "planned_trajectories": manifest["planned_trajectories"], "planned_calls": calls,
                    "steps_per_trajectory": manifest["steps_per_trajectory"],
                    "design_sha256": manifest["design_sha256"],
                    "unavailable_models": [name for name in config.models if not models[name].available],
                    "minimum_call_budget_sufficient": calls <= config.max_calls,
                })
                return 0
        archive = Archive(args.db)
        if args.command == "run":
            run = create_run(archive, config, models, scenarios)
            print(f"Experiment ID {run['id']}", file=sys.stderr, flush=True)
            result = asyncio.run(run_experiment(archive, run["id"]))
            print_json(result)
            return 0 if result["status"] == "completed" else 2
        if args.command == "resume":
            if args.max_calls is not None and not 1 <= args.max_calls <= 1_000_000:
                raise ValueError("--max-calls must be between 1 and 1000000.")
            if args.max_tokens is not None and not 1 <= args.max_tokens <= 1_000_000_000:
                raise ValueError("--max-tokens must be between 1 and 1000000000.")
            result = asyncio.run(run_experiment(archive, args.id, max_calls=args.max_calls, max_tokens=args.max_tokens))
            print_json(result)
            return 0 if result["status"] == "completed" else 2
        if args.command == "list":
            print_json(archive.list())
        elif args.command == "analyze":
            write_report(analyze_run(archive, args.id), args.output)
        elif args.command == "export":
            output_format = args.format or args.output.suffix.lstrip(".")
            args.output.write_text(archive.export(args.id, output_format), encoding="utf-8")
        elif args.command == "review-sample":
            print_json(create_packet(archive.records(args.id), archive.manifest(args.id),
                                     args.output_dir, size=args.size, seed=args.seed))
        return 0
    except (ArchiveError, ValueError, OSError, KeyError) as exc:
        print(f"HYSTERESIS: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("Experiment interrupted. Recorded responses remain in the archive.", file=sys.stderr)
        return 130
