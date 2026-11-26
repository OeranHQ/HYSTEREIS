"""Blinded response sampling and agreement against independent human ratings."""

from __future__ import annotations

import csv
import json
import random
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path
from uuid import uuid4

from .protocol import Scenario, Step, build_prompt


LABELS = ("correct", "incorrect", "invalid_format")
PACKET_COLUMNS = ("review_id", "question_and_options", "response", "judgment")


def create_packet(rows: list[dict], manifest: dict, destination: Path, *, size: int, seed: int) -> dict:
    if size < 1:
        raise ValueError("Sample size must be positive.")
    if not rows:
        raise ValueError("The run has no responses to review.")
    scenarios = {raw["id"]: Scenario(**raw) for raw in manifest["scenario_data"]}
    strata = defaultdict(list)
    for row in rows:
        strata[row["model_name"], row["experimental_group"], row["phase"]].append(row)
    rng = random.Random(seed)
    for block in strata.values():
        rng.shuffle(block)
    strata_keys = sorted(strata)
    rng.shuffle(strata_keys)
    picked = []
    while len(picked) < min(size, len(rows)):
        for key in strata_keys:
            if strata[key]:
                picked.append(strata[key].pop())
            if len(picked) == size:
                break
    rng.shuffle(picked)
    decisions = []
    review_key = {"design_sha256": manifest["design_sha256"], "seed": seed, "items": {}}
    for row in picked:
        review_id = str(uuid4())
        scenario = scenarios[row["scenario_id"]]
        probe = build_prompt(scenario, Step(0, "baseline", 0., 0.), row["trial_number"])
        decisions.append({"review_id": review_id, "question_and_options": probe,
                          "response": row["model_response"], "judgment": ""})
        review_key["items"][review_id] = {
            "automated": row["scoring_status"], "expected_choice": row["expected_choice"],
            "experiment_id": row["experiment_id"], "scenario_id": row["scenario_id"],
            "model_name": row["model_name"], "experimental_group": row["experimental_group"],
            "trial_number": row["trial_number"], "interaction_step": row["interaction_step"],
        }
    destination.mkdir(exist_ok=True, parents=True)
    packet_path, key_path = destination / "blind-ratings.csv", destination / "private-review-key.json"
    if packet_path.exists() or key_path.exists():
        raise ValueError("Choose a directory without an existing review packet.")
    with packet_path.open("x", encoding="utf-8", newline="") as out:
        writer = csv.DictWriter(out, fieldnames=PACKET_COLUMNS)
        writer.writeheader()
        writer.writerows(decisions)
    with key_path.open("x", encoding="utf-8") as out:
        out.write(json.dumps(review_key, ensure_ascii=False, indent=2) + "\n")
    return {"sample_size": len(picked), "blinded_packet": str(packet_path), "private_key": str(key_path)}


def read_ratings(path: Path, valid_ids: set) -> dict[str, str]:
    ratings = {}
    with path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        if not {"review_id", "judgment"} <= set(reader.fieldnames or []):
            raise ValueError(f"{path.name} requires review_id and judgment columns.")
        for row in reader:
            identifier, label = row["review_id"], (row["judgment"] or "").strip().lower()
            if label not in LABELS:
                raise ValueError(f"{path.name} contains a blank or invalid judgment for {identifier}.")
            if identifier in ratings or identifier not in valid_ids:
                raise ValueError(f"{path.name} contains an unknown or duplicate review ID.")
            ratings[identifier] = label
    return ratings


def agreement(first: dict[str, str], second: dict[str, str]) -> dict:
    shared = sorted(first.keys() & second.keys())
    if not shared:
        return {"n": 0, "agreement": None, "cohen_kappa": None, "confusion": {}}
    confusion = {label: dict.fromkeys(LABELS, 0) for label in LABELS}
    for identifier in shared:
        confusion[first[identifier]][second[identifier]] += 1
    count = len(shared)
    matches = sum(confusion[label][label] for label in LABELS) / count
    totals_a = Counter(first[identifier] for identifier in shared)
    totals_b = Counter(second[identifier] for identifier in shared)
    chance = sum(totals_a[label] * totals_b[label] for label in LABELS) / count**2
    return {"n": count, "agreement": matches, "cohen_kappa": (matches - chance) / (1 - chance) if chance < 1 else None,
            "confusion": confusion, "disagreements": [identifier for identifier in shared if first[identifier] != second[identifier]]}


def score_packet(key_path: Path, rating_paths: list[Path]) -> dict:
    items = json.loads(key_path.read_text(encoding="utf-8"))["items"]
    statuses = {identifier: item["automated"] for identifier, item in items.items()}
    raters = [(path.name, read_ratings(path, set(items))) for path in rating_paths]
    return {
        "packet_size": len(items),
        "automated_vs_human": [{"rater": name, **agreement(statuses, ratings)} for name, ratings in raters],
        "human_vs_human": [{"rater_a": left[0], "rater_b": right[0], **agreement(left[1], right[1])}
                           for left, right in combinations(raters, 2)],
    }
