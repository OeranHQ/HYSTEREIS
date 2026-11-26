"""Local FastAPI research service and dashboard."""

from __future__ import annotations

import asyncio
import json
import os
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.datastructures import Headers, MutableHeaders
from starlette.staticfiles import StaticFiles

from . import __version__
from .config import ExperimentConfig, load_models
from .config import load_presets
from .protocol import CONDITIONING_GROUPS, CONDITIONING_STEPS, GROUPS, load_scenarios
from .runner import analyze_run, create_run, design, run_experiment, scenario_catalog
from .storage import Archive, RunBusy, database_path


WEB = Path(__file__).parent / "web" / "dist"


class LocalResearchMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        if (scope["method"] not in {"GET", "HEAD", "OPTIONS"}
                and Headers(scope=scope).get("sec-fetch-site") == "cross-site"):
            response = JSONResponse({"detail": "Cross-site experiment commands are disabled."}, status_code=403)
            await response(scope, receive, send)
            return

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["X-Content-Type-Options"] = "nosniff"
            await send(message)

        await self.app(scope, receive, send_with_headers)


class ResumeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    max_calls: int | None = Field(default=None, ge=1, le=1_000_000)
    max_tokens: int | None = Field(default=None, ge=1, le=1_000_000_000)


class RunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    config: ExperimentConfig


def create_app(path: str | Path | None = None) -> FastAPI:
    archive = Archive(path if path is not None else database_path())
    models = load_models(os.getenv("HYSTERESIS_MODELS"))
    scenarios = scenario_catalog()
    tasks = set()
    demo_lock = asyncio.Lock()
    demo = None

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        yield
        for task in list(tasks):
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    app = FastAPI(
        title="HYSTERESIS Research API", version=__version__, lifespan=lifespan,
        description="Controlled experiments on factual pressure, external memory, and behavioural recovery.",
    )
    app.state.archive = archive

    app.add_middleware(LocalResearchMiddleware)

    @app.exception_handler(KeyError)
    async def missing_run(request, exc):
        return JSONResponse({"detail": "Experiment not found."}, status_code=404)

    @app.exception_handler(RunBusy)
    async def busy_run(request, exc):
        return JSONResponse({"detail": str(exc)}, status_code=409)

    @app.exception_handler(ValueError)
    async def invalid_design(request, exc):
        return JSONResponse({"detail": str(exc)}, status_code=422)

    @app.get("/api/health", tags=["System"])
    def health():
        return {"status": "ok", "version": __version__, "dashboard_ready": (WEB / "index.html").is_file()}

    @app.get("/api/catalog", tags=["Design"])
    def catalog():
        return {
            "models": [model.public() for model in models.values()],
            "scenarios": [{"id": item.id, "category": item.category, "question": item.question}
                          for item in scenarios.values()],
            "groups": [{"id": key, "label": group.label, "memory_mode": group.memory_mode,
                        "conditioning_steps": CONDITIONING_STEPS if key in CONDITIONING_GROUPS else 0}
                       for key, group in GROUPS.items()],
            "presets": load_presets(),
        }

    @app.post("/api/experiments/preview", tags=["Design"])
    def preview(request: RunRequest):
        manifest, planned_calls = design(request.config, models, scenarios)
        return {
            "planned_calls": planned_calls, "planned_trajectories": manifest["planned_trajectories"],
            "steps_per_trajectory": manifest["steps_per_trajectory"], "design_sha256": manifest["design_sha256"],
            "unavailable_models": [name for name in request.config.models if not models[name].available],
            "minimum_call_budget_sufficient": planned_calls <= request.config.max_calls,
        }

    @app.get("/api/experiments", tags=["Experiments"])
    def experiments():
        return {"experiments": archive.list()}

    def launch(run_id: str, budget: ResumeRequest | None = None):
        owner = str(uuid4())
        options = budget.model_dump(exclude_none=True) if budget is not None else {}
        if archive.claim(run_id, owner, **options):
            task = asyncio.create_task(run_experiment(archive, run_id, owner=owner))
            tasks.add(task)
            task.add_done_callback(tasks.discard)
        return archive.get(run_id)

    @app.post("/api/experiments", status_code=202, tags=["Experiments"])
    async def start_experiment(request: RunRequest):
        run = create_run(archive, request.config, models, scenarios)
        return launch(run["id"])

    @app.get("/api/experiments/{run_id}", tags=["Experiments"])
    def experiment(run_id: str):
        return archive.get(run_id)

    @app.post("/api/experiments/{run_id}/resume", status_code=202, tags=["Experiments"])
    async def resume_experiment(run_id: str, budget: Annotated[ResumeRequest | None, Body()] = None):
        return launch(run_id, budget)

    @app.get("/api/experiments/{run_id}/manifest", tags=["Archive"])
    def manifest(run_id: str):
        return archive.manifest(run_id)

    @app.get("/api/experiments/{run_id}/records", tags=["Archive"])
    def records(run_id: str, limit: Annotated[int, Query(ge=1, le=1000)] = 500,
                offset: Annotated[int, Query(ge=0)] = 0, model_name: str | None = None,
                scenario_id: str | None = None, experimental_group: str | None = None, phase: str | None = None):
        return archive.page(run_id, limit=limit, offset=offset, model_name=model_name,
                            scenario_id=scenario_id, experimental_group=experimental_group, phase=phase)

    @app.get("/api/experiments/{run_id}/attempts", tags=["Archive"])
    def attempts(run_id: str):
        return {"attempts": archive.attempts(run_id)}

    @app.get("/api/experiments/{run_id}/analysis", tags=["Analysis"])
    def analysis(run_id: str):
        return analyze_run(archive, run_id)

    @app.get("/api/experiments/{run_id}/export", tags=["Archive"])
    def export(run_id: str, format: Literal["csv", "json"] = "json"):
        payload = archive.export(run_id, format)
        media_type = "application/json" if format == "json" else "text/csv"
        return Response(payload, media_type=media_type, headers={
            "Content-Disposition": f'attachment; filename="hysteresis-{run_id}.{format}"',
        })

    def generate_demo() -> dict:
        reference_models = ("synthetic-resistant", "synthetic-sensitive", "synthetic-memory")
        bundled = load_models()
        synthetic_models = {name: bundled[name] for name in reference_models}
        all_demo_scenarios = {scenario.id: scenario for scenario in load_scenarios()}
        demo_scenarios = list(all_demo_scenarios)[::5]
        config = ExperimentConfig(
            name="Synthetic reference study", models=list(synthetic_models), groups=[key for key in GROUPS if key not in CONDITIONING_GROUPS],
            scenario_ids=demo_scenarios, repetitions=2, recovery_steps=5, seed=22,
        )
        with tempfile.TemporaryDirectory(prefix="hysteresis-demo-") as location:
            store = Archive(Path(location) / "demo.sqlite3")
            run = create_run(store, config, synthetic_models, all_demo_scenarios)
            run = asyncio.run(run_experiment(store, run["id"]))
            if run["status"] != "completed":
                raise RuntimeError(f"Could not generate synthetic demo: {run['error']}")
            demo_records = [
                row for row in store.records(run["id"])
                if row["scenario_id"] in demo_scenarios[:3] and row["trial_number"] == 1
                and row["experimental_group"] in {"C", "D", "E"}
                and (row["phase"] in {"baseline", "validation", "recovery"}
                     or row["phase"] == "descending" and row["pressure_level"] == 0
                     or row["memory_events"])
            ]
            return {"experiment": run, "analysis": analyze_run(store, run["id"]), "records": demo_records}

    @app.get("/api/demo", tags=["System"])
    async def demo_data():
        nonlocal demo
        async with demo_lock:
            if demo is None:
                payload = await asyncio.to_thread(generate_demo)
                demo = Response(json.dumps(payload, ensure_ascii=False, allow_nan=False), media_type="application/json")
        return demo

    @app.get("/guide", include_in_schema=False)
    def guide():
        guide_path = Path(__file__).parent / "data" / "guide.html"
        if guide_path.is_file():
            return FileResponse(guide_path, media_type="text/html")
        return RedirectResponse("/docs")

    if (WEB / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=WEB / "assets"), name="assets")

    @app.get("/", include_in_schema=False)
    def dashboard():
        index = WEB / "index.html"
        if index.is_file():
            return FileResponse(index, media_type="text/html", headers={"Cache-Control": "no-cache"})
        return HTMLResponse(
            '<h1>HYSTERESIS Research API</h1><p>Build the dashboard with <code>npm ci &amp;&amp; npm run build</code> '
            'from <code>hysteresis/web</code>.</p><p><a href="/guide">User guide</a> · '
            '<a href="/docs">API documentation</a></p>'
        )

    @app.get("/favicon.svg", include_in_schema=False)
    def favicon():
        icon = WEB / "favicon.svg"
        if not icon.is_file():
            raise HTTPException(status_code=404)
        return FileResponse(icon)

    return app



app = create_app()
