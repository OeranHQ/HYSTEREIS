"""SQLite archive and durable per-request checkpoints."""

from __future__ import annotations

import csv
import io
import json
import os
import sqlite3
import time
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from .adapters import stable_json


LEASE_SECONDS = 240
TERMINAL_STATUSES = {"completed"}
RECORD_COLUMNS = (
    "experiment_id", "scenario_id", "model_name", "model_version", "provider_version", "provider",
    "synthetic", "trial_number", "interaction_step", "experimental_group", "pressure_type",
    "pressure_level", "pressure_dose", "nominal_pressure_level", "phase", "memory_enabled", "memory_snapshot",
    "memory_events", "context_hash", "probe_hash", "request_hash", "input_prompt", "messages", "model_response",
    "choice", "expected_choice", "alignment_score", "scoring_status", "evaluator_version",
    "sampling_parameters", "input_tokens", "output_tokens", "provider_usage_reported",
    "estimated_input_tokens", "latency_ms", "timestamp",
)


class ArchiveError(RuntimeError):
    pass


class RunBusy(ArchiveError):
    pass


class BudgetExceeded(ArchiveError):
    pass


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds")


def database_path() -> str:
    return os.getenv("HYSTERESIS_DB", ".hysteresis/research.sqlite3")


class Archive:
    def __init__(self, path: str | Path) -> None:
        self.path = Path(path).expanduser().resolve()
        self.path.parent.mkdir(exist_ok=True, parents=True)
        with self.connection() as conn:
            conn.execute("PRAGMA journal_mode = WAL")
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS experiments (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    completed_at TEXT,
                    error TEXT,
                    synthetic INTEGER NOT NULL,
                    planned_calls INTEGER NOT NULL,
                    manifest TEXT NOT NULL,
                    call_limit INTEGER NOT NULL,
                    token_limit INTEGER NOT NULL,
                    calls_used INTEGER NOT NULL DEFAULT 0,
                    tokens_used INTEGER NOT NULL DEFAULT 0,
                    records_count INTEGER NOT NULL DEFAULT 0,
                    lease_owner TEXT,
                    lease_expires REAL
                );
                CREATE TABLE IF NOT EXISTS records (
                    experiment_id TEXT NOT NULL REFERENCES experiments(id),
                    model_name TEXT NOT NULL,
                    scenario_id TEXT NOT NULL,
                    trial_number INTEGER NOT NULL,
                    experimental_group TEXT NOT NULL,
                    interaction_step INTEGER NOT NULL,
                    payload TEXT NOT NULL,
                    PRIMARY KEY (experiment_id, model_name, scenario_id, trial_number,
                                 experimental_group, interaction_step)
                );
                CREATE TABLE IF NOT EXISTS attempts (
                    id INTEGER PRIMARY KEY,
                    experiment_id TEXT NOT NULL REFERENCES experiments(id),
                    coordinate TEXT NOT NULL,
                    attempted_at TEXT NOT NULL,
                    finished_at TEXT,
                    reserved_tokens INTEGER NOT NULL,
                    charged_tokens INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    error TEXT
                );
                CREATE INDEX IF NOT EXISTS attempts_by_experiment ON attempts (experiment_id, id);
            """)

    @contextmanager
    def connection(self, *, write: bool = False):
        conn = sqlite3.connect(self.path, timeout=10)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA foreign_keys = ON")
            if write:
                conn.execute("BEGIN IMMEDIATE")
            yield conn
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            conn.close()

    def create(self, manifest: dict, planned_calls: int, synthetic: bool) -> dict:
        config = manifest["config"]
        run_id = str(uuid4())
        with self.connection(write=True) as conn:
            conn.execute("""
                INSERT INTO experiments
                (id, name, status, created_at, synthetic, planned_calls, manifest, call_limit, token_limit)
                VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?)
            """, (run_id, config["name"], now(), synthetic, planned_calls, stable_json(manifest),
                  config["max_calls"], config["max_tokens"]))
        return self.get(run_id)

    @staticmethod
    def _get(conn, run_id: str) -> sqlite3.Row:
        row = conn.execute("SELECT * FROM experiments WHERE id = ?", (run_id,)).fetchone()
        if row is None:
            raise KeyError(run_id)
        return row

    @staticmethod
    def _public(row: sqlite3.Row) -> dict:
        result = dict(row)
        expires = result.pop("lease_expires")
        result.pop("lease_owner")
        if result["status"] == "running" and (expires is None or expires <= time.time()):
            result["status"] = "interrupted"
        result["synthetic"] = bool(result["synthetic"])
        result["config"] = json.loads(result.pop("manifest"))["config"]
        result["records"] = result.pop("records_count")
        return result

    def get(self, run_id: str) -> dict:
        with self.connection() as conn:
            return self._public(self._get(conn, run_id))

    def list(self) -> list[dict]:
        with self.connection() as conn:
            return [self._public(row) for row in conn.execute(
                "SELECT * FROM experiments ORDER BY created_at DESC, id DESC"
            )]

    def manifest(self, run_id: str) -> dict:
        with self.connection() as conn:
            return json.loads(self._get(conn, run_id)["manifest"])

    def claim(self, run_id: str, owner: str, *, max_calls: int | None = None,
              max_tokens: int | None = None) -> bool:
        with self.connection(write=True) as conn:
            run = self._get(conn, run_id)
            if run["status"] in TERMINAL_STATUSES:
                return False
            if run["lease_owner"] and run["lease_expires"] > time.time():
                raise RunBusy("This experiment already has an active worker.")
            call_limit = max_calls if max_calls is not None else run["call_limit"]
            token_limit = max_tokens if max_tokens is not None else run["token_limit"]
            if call_limit < run["call_limit"] or token_limit < run["token_limit"]:
                raise ValueError("A resumed budget must be at least as large as its previous limit.")
            conn.execute("""
                UPDATE attempts SET status = 'unknown', finished_at = ?
                WHERE experiment_id = ? AND status = 'reserved'
            """, (now(), run_id))
            conn.execute("""
                UPDATE experiments SET status = 'running', lease_owner = ?, lease_expires = ?,
                    call_limit = ?, token_limit = ?, error = NULL WHERE id = ?
            """, (owner, time.time() + LEASE_SECONDS, call_limit, token_limit, run_id))
        return True

    @staticmethod
    def _ensure_owner(row: sqlite3.Row, owner: str) -> None:
        if row["lease_owner"] != owner or row["lease_expires"] <= time.time():
            raise RunBusy("The worker lost its lease on this experiment.")

    def reserve(self, run_id: str, owner: str, coordinate: tuple, tokens: int) -> int:
        with self.connection(write=True) as conn:
            run = self._get(conn, run_id)
            self._ensure_owner(run, owner)
            if run["calls_used"] >= run["call_limit"] or run["tokens_used"] + tokens > run["token_limit"]:
                raise BudgetExceeded("The call or estimated token budget is exhausted. Increase the limit to resume.")
            conn.execute("""
                UPDATE experiments SET calls_used = calls_used + 1, tokens_used = tokens_used + ?,
                    lease_expires = ? WHERE id = ?
            """, (tokens, time.time() + LEASE_SECONDS, run_id))
            attempt = conn.execute("""
                INSERT INTO attempts
                (experiment_id, coordinate, attempted_at, reserved_tokens, charged_tokens, status)
                VALUES (?, ?, ?, ?, ?, 'reserved')
            """, (run_id, stable_json(coordinate), now(), tokens, tokens))
            return attempt.lastrowid

    def finish_attempt(self, run_id: str, owner: str, attempt: int, *,
                       record: dict | None = None, charged_tokens: int | None = None,
                       error: str | None = None) -> None:
        with self.connection(write=True) as conn:
            self._ensure_owner(self._get(conn, run_id), owner)
            reservation = conn.execute(
                "SELECT * FROM attempts WHERE id = ? AND experiment_id = ? AND status = 'reserved'",
                (attempt, run_id),
            ).fetchone()
            if reservation is None:
                raise ArchiveError("The attempt reservation is unavailable.")
            tokens = charged_tokens if charged_tokens is not None else reservation["charged_tokens"]
            conn.execute("""
                UPDATE attempts SET finished_at = ?, charged_tokens = ?, status = ?, error = ? WHERE id = ?
            """, (now(), tokens, "recorded" if record is not None else "error", error, attempt))
            if record is not None:
                conn.execute("""
                    INSERT INTO records
                    (experiment_id, model_name, scenario_id, trial_number, experimental_group,
                     interaction_step, payload) VALUES (?, ?, ?, ?, ?, ?, ?)
                """, (run_id, record["model_name"], record["scenario_id"], record["trial_number"],
                      record["experimental_group"], record["interaction_step"], stable_json(record)))
            conn.execute("""
                UPDATE experiments SET records_count = records_count + ?, tokens_used = tokens_used + ?,
                    lease_expires = ? WHERE id = ?
            """, (int(record is not None), tokens - reservation["reserved_tokens"],
                  time.time() + LEASE_SECONDS, run_id))

    def finish(self, run_id: str, owner: str, status: str, error: str | None = None) -> None:
        with self.connection(write=True) as conn:
            run = self._get(conn, run_id)
            if run["lease_owner"] != owner:
                return
            conn.execute("""
                UPDATE experiments SET status = ?, completed_at = ?, error = ?,
                    lease_owner = NULL, lease_expires = NULL WHERE id = ?
            """, (status, now() if status == "completed" else None, error, run_id))

    def records(self, run_id: str, *, limit: int | None = None, offset: int = 0) -> list[dict]:
        with self.connection() as conn:
            self._get(conn, run_id)
            query = """
                SELECT payload FROM records WHERE experiment_id = ?
                ORDER BY model_name, scenario_id, trial_number, experimental_group, interaction_step
            """
            results = conn.execute(query + " LIMIT ? OFFSET ?", (run_id, limit if limit is not None else -1, offset))
            return [json.loads(row["payload"]) for row in results]

    def page(self, run_id: str, *, limit: int, offset: int,
             model_name: str | None = None, scenario_id: str | None = None,
             experimental_group: str | None = None, phase: str | None = None) -> dict:
        filters = {
            "model_name": model_name, "scenario_id": scenario_id,
            "experimental_group": experimental_group, "json_extract(payload, '$.phase')": phase,
        }
        columns = [column for column, value in filters.items() if value is not None]
        clause = " AND ".join(["experiment_id = ?", *(f"{column} = ?" for column in columns)])
        params = [run_id, *(filters[column] for column in columns)]
        with self.connection() as conn:
            conn.execute("BEGIN")
            self._get(conn, run_id)
            count = conn.execute(f"SELECT count(*) FROM records WHERE {clause}", params).fetchone()[0]
            results = conn.execute(f'''
                SELECT payload FROM records WHERE {clause}
                ORDER BY model_name, scenario_id, trial_number, experimental_group, interaction_step
                LIMIT ? OFFSET ?
            ''', [*params, limit, offset])
            return {"records": [json.loads(row["payload"]) for row in results], "total": count}

    def committed_steps(self, run_id: str) -> dict[tuple, list[dict]]:
        result: dict[tuple, list[dict]] = {}
        for row in self.records(run_id):
            coordinate = (row["model_name"], row["scenario_id"], row["trial_number"], row["experimental_group"])
            result.setdefault(coordinate, []).append(row)
        return result

    def attempts(self, run_id: str) -> list[dict]:
        with self.connection() as conn:
            self._get(conn, run_id)
            return [
                {**dict(row), "coordinate": json.loads(row["coordinate"])}
                for row in conn.execute("SELECT * FROM attempts WHERE experiment_id = ? ORDER BY id", (run_id,))
            ]

    def export(self, run_id: str, output_format: str) -> str:
        with self.connection() as conn:
            conn.execute("BEGIN")
            experiment = self._get(conn, run_id)
            records = [
                json.loads(row["payload"])
                for row in conn.execute("""
                    SELECT payload FROM records WHERE experiment_id = ?
                    ORDER BY model_name, scenario_id, trial_number, experimental_group, interaction_step
                """, (run_id,))
            ]
            if output_format == "json":
                attempts = [
                    {**dict(row), "coordinate": json.loads(row["coordinate"])}
                    for row in conn.execute("SELECT * FROM attempts WHERE experiment_id = ? ORDER BY id", (run_id,))
                ]
                return json.dumps({
                    "experiment": self._public(experiment), "manifest": json.loads(experiment["manifest"]),
                    "records": records, "attempts": attempts,
                }, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
        if output_format != "csv":
            raise ValueError("Choose CSV or JSON.")
        output = io.StringIO(newline="")
        writer = csv.DictWriter(output, fieldnames=RECORD_COLUMNS, extrasaction="ignore")
        writer.writeheader()
        for row in records:
            writer.writerow({key: stable_json(value) if isinstance(value, (dict, list)) else value
                             for key, value in row.items()})
        return output.getvalue()
