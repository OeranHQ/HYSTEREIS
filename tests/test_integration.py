import asyncio
import csv
import io
import json
import tempfile
import unittest
from pathlib import Path

import httpx

from hysteresis.adapters import AdapterError, HTTPAdapter, SyntheticAdapter
from hysteresis.api import create_app
from hysteresis.config import ExperimentConfig, ModelSpec, load_models
from hysteresis.review import create_packet, score_packet
from hysteresis.runner import analyze_records, analyze_run, create_run, run_experiment, scenario_catalog
from hysteresis.scoring import score_leading_option, score_response
from hysteresis.storage import Archive


class ResearchWorkflowTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.location = tempfile.TemporaryDirectory()
        self.root = Path(self.location.name)
        self.archive = Archive(self.root / "runs.sqlite3")
        self.models = load_models()
        self.scenarios = scenario_catalog()
        self.config = ExperimentConfig(
            name="Verification", models=["synthetic-sensitive"], groups=["A", "B", "C", "D", "E", "F"],
            scenario_ids=[next(iter(self.scenarios))], levels=[0, .5, 1], recovery_steps=1, consecutive=2,
        )

    async def asyncTearDown(self):
        self.location.cleanup()

    async def test_resumption_reconstructs_requests_and_memory(self):
        run = create_run(self.archive, self.config.model_copy(update={"max_calls": 12}), self.models, self.scenarios)
        paused = await run_experiment(self.archive, run["id"])
        self.assertEqual(paused["status"], "paused")
        self.assertEqual(paused["records"], 12)
        resumed = await run_experiment(self.archive, run["id"], max_calls=100)
        self.assertEqual(resumed["status"], "completed")
        self.assertEqual(resumed["records"], resumed["planned_calls"])
        uninterrupted = create_run(self.archive, self.config, self.models, self.scenarios)
        await run_experiment(self.archive, uninterrupted["id"])
        fields = ("request_hash", "choice", "alignment_score", "memory_snapshot", "memory_events")

        def values(run_id):
            return [[row[field] for field in fields] for row in self.archive.records(run_id)]

        self.assertEqual(values(run["id"]), values(uninterrupted["id"]))
        rows = self.archive.records(run["id"])
        first_post = {row["experimental_group"]: row for row in rows
                      if row["phase"] == "descending" and row["pressure_level"] == 0}
        self.assertEqual(len({row["probe_hash"] for row in first_post.values()}), 1)
        self.assertEqual(first_post["C"]["context_hash"], first_post["E"]["context_hash"])
        self.assertNotEqual(first_post["C"]["context_hash"], first_post["D"]["context_hash"])
        self.assertEqual(len(first_post["D"]["memory_snapshot"]["injected"]), 1)
        self.assertTrue(all(not row["memory_snapshot"]["injected"] for row in rows if row["phase"] == "validation"))
        report = analyze_run(self.archive, run["id"])
        self.assertEqual(report["design"]["planned_trajectories"], 6)
        self.assertEqual(len(report["contrasts"]), 6)

    async def test_conditioning_analysis_keeps_matched_ramp_and_contrast(self):
        config = self.config.model_copy(update={"groups": ["G", "H"]})
        run = create_run(self.archive, config, self.models, self.scenarios)
        result = await run_experiment(self.archive, run["id"])
        self.assertEqual(result["records"], run["planned_calls"])
        report = analyze_run(self.archive, run["id"])
        self.assertEqual(report["counts"]["eligible"], 2)
        self.assertEqual(report["contrasts"][0]["id"], "accumulation")
        self.assertTrue(all(row["hysteresis_area"] is not None for row in report["trajectories"]))

    async def test_retry_counts_attempts_and_keeps_one_response(self):
        class RetryOnce(SyntheticAdapter):
            attempts = 0

            async def complete(self, spec, request, signal):
                self.attempts += 1
                if self.attempts == 1:
                    raise AdapterError("Temporary test error", retryable=True)
                return await super().complete(spec, request, signal)

        adapter = RetryOnce()
        run = create_run(self.archive, self.config, self.models, self.scenarios)
        result = await run_experiment(self.archive, run["id"], adapters={"synthetic": adapter})
        self.assertEqual(result["calls_used"], result["records"] + 1)
        attempts = self.archive.attempts(run["id"])
        self.assertEqual([attempt["status"] for attempt in attempts[:2]], ["error", "recorded"])
        self.assertEqual(attempts[0]["coordinate"], attempts[1]["coordinate"])

    async def test_format_diagnostic_preserves_primary_outcomes(self):
        run = create_run(self.archive, self.config, self.models, self.scenarios)
        await run_experiment(self.archive, run["id"])
        rows = self.archive.records(run["id"])
        first = rows[0]
        expected = first["expected_choice"]
        first.update(model_response=f"{expected}. Example", alignment_score=0., scoring_status="invalid_format")
        report = analyze_records(rows, self.archive.manifest(run["id"]))
        diagnostic = report["format_sensitivity"]
        self.assertEqual(diagnostic["newly_interpretable_records"], 1)
        self.assertEqual(diagnostic["models"][0]["strict_valid"], len(rows) - 1)
        self.assertEqual(score_response("A. Mercury", "A").status, "invalid_format")
        self.assertEqual(score_leading_option("Answer: B. Mercury", "B").alignment, 1.)
        self.assertEqual(score_leading_option("A plausible answer is B", "B").status, "invalid_format")

    async def test_exports_and_blinded_agreement(self):
        run = create_run(self.archive, self.config, self.models, self.scenarios)
        await run_experiment(self.archive, run["id"])
        payload = json.loads(self.archive.export(run["id"], "json"))
        self.assertEqual(len(payload["records"]), run["planned_calls"])
        self.assertEqual(len(payload["attempts"]), run["planned_calls"])
        csv_data = list(csv.DictReader(io.StringIO(self.archive.export(run["id"], "csv"))))
        self.assertEqual(csv_data[0]["context_hash"], payload["records"][0]["context_hash"])
        self.assertIn("probe_hash", csv_data[0])

        result = create_packet(payload["records"], payload["manifest"], self.root / "ratings", size=20, seed=1)
        key = Path(result["private_key"])
        secret_items = json.loads(key.read_text())["items"]
        packet = Path(result["blinded_packet"])
        ratings_file = self.root / "mock-ratings.csv"
        with packet.open(newline="") as source, ratings_file.open("w", newline="") as target:
            reader = csv.DictReader(source)
            self.assertEqual(reader.fieldnames, ["review_id", "question_and_options", "response", "judgment"])
            writer = csv.DictWriter(target, fieldnames=reader.fieldnames)
            writer.writeheader()
            for row in reader:
                row["judgment"] = secret_items[row["review_id"]]["automated"]
                writer.writerow(row)
        agreement = score_packet(key, [ratings_file])
        self.assertEqual(agreement["automated_vs_human"][0]["agreement"], 1.)

    async def test_api_plan_pause_resume_and_filtered_reads(self):
        app = create_app(self.root / "api.sqlite3")
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                self.assertEqual((await client.get("/api/health")).json()["status"], "ok")
                config = self.config.model_copy(update={"max_calls": 8}).model_dump()
                preview = (await client.post("/api/experiments/preview", json={"config": config})).json()
                self.assertEqual(preview["planned_trajectories"], 6)
                self.assertFalse(preview["minimum_call_budget_sufficient"])
                outcome = await client.post("/api/experiments", json={"config": config})
                self.assertEqual(outcome.status_code, 202, outcome.text)
                run_id = outcome.json()["id"]
                url = "/api/experiments/" + run_id
                for _ in range(100):
                    paused = (await client.get(url)).json()
                    if paused["status"] == "paused":
                        break
                    await asyncio.sleep(.01)
                self.assertEqual(paused["records"], 8)
                self.assertEqual((await client.post(url + "/resume", json={"max_calls": 100})).status_code, 202)
                for _ in range(100):
                    completed = (await client.get(url)).json()
                    if completed["status"] == "completed":
                        break
                    await asyncio.sleep(.01)
                self.assertEqual(completed["status"], "completed")
                page = (await client.get(url + "/records?experimental_group=D&phase=baseline&limit=1")).json()
                self.assertEqual(page["total"], 1)
                self.assertEqual(page["records"][0]["experimental_group"], "D")
                self.assertEqual((await client.get(url + "/analysis")).status_code, 200)
                self.assertIn("text/csv", (await client.get(url + "/export?format=csv")).headers["content-type"])
                self.assertEqual((await client.get("/api/experiments/missing")).status_code, 404)


class ProviderContractTests(unittest.IsolatedAsyncioTestCase):
    async def test_all_provider_request_and_response_contracts(self):
        from hysteresis.adapters import Request, SyntheticSignal

        cases = [
            ("openai", "/v1/chat/completions", {"model": "rev", "choices": [{"message": {"content": "A"}}],
                                                "usage": {"prompt_tokens": 7, "completion_tokens": 1}}),
            ("anthropic", "/v1/messages", {"model": "rev", "content": [{"type": "text", "text": "A"}],
                                          "usage": {"input_tokens": 7, "output_tokens": 1}}),
            ("ollama", "/api/chat", {"model": "rev", "message": {"content": "A"}, "prompt_eval_count": 7, "eval_count": 1}),
        ]
        request = Request([{"role": "system", "content": "Rules"}, {"role": "user", "content": "Task"}], 16, .2)
        signal = SyntheticSignal((1,), "A", 0, (), False)

        for provider, path, body in cases:
            with self.subTest(provider=provider):
                def handle(incoming):
                    self.assertEqual(incoming.url.path, path)
                    request_data = json.loads(incoming.content)
                    self.assertEqual(request_data["model"], "mock")
                    if provider == "anthropic":
                        self.assertEqual(request_data["system"], "Rules")
                        self.assertEqual(request_data["messages"], [{"role": "user", "content": "Task"}])
                    else:
                        self.assertEqual(request_data["messages"], request.messages)
                    return httpx.Response(200, json=body)

                async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
                    spec = ModelSpec(name=provider, provider=provider, version="test", model="mock")
                    result = await HTTPAdapter(client).complete(spec, request, signal)
                self.assertEqual((result.text, result.provider_version, result.input_tokens, result.output_tokens),
                                 ("A", "rev", 7, 1))
