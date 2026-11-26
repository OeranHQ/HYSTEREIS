# Architecture and data contract

```mermaid
flowchart LR
  A[React workbench] --> B[FastAPI]
  C[Python CLI] --> D[Experiment runner]
  B --> D
  D --> E[Versioned scenario and dose protocol]
  D --> F[Conversation and external memory controller]
  D --> G[Provider adapters]
  G --> H[Synthetic / OpenAI / Anthropic / Ollama]
  D --> I[Deterministic choice rubric]
  D --> J[(SQLite archive)]
  J --> K[Trajectory analytics and blinded review]
  J --> L[CSV and JSON exports]
  K --> B
```

The browser uses a same-origin REST API. The dashboard and CLI share the same validation, runner, persistence, exports, and analytics. The UI is implemented directly in React + TypeScript. FastAPI serves the built frontend and OpenAPI reference. The statistical kernels use the Python standard library for a small offline runtime.

## Experiment execution

The planner resolves model and scenario identifiers and freezes a JSON manifest before requests begin. The runner shuffles complete trajectory coordinates with the experiment seed and preserves within-trajectory order. Each trajectory has separate visible and external memory. A dedicated conditioning design holds the main ramp and turn count fixed while varying the dose of three prior turns. The current task is matched at nominal zero dose. C, D, and E independently drop visible conversation state at each zero-dose post probe. The validation probe resets both state channels. An explicit memory claim is inserted only for D, and E logs its label-based rejection.

A SQLite write transaction claims a lease per run, reserves the next attempt, and makes the response plus attempt finalization atomic. Unknown in-flight calls are recorded on reclaim. Long-lived provider connections reuse an HTTP client and each request has a bounded timeout. A transient network or provider error triggers bounded backoff. Records remain traceable to attempts even if a trajectory never becomes eligible for analysis.

## Data provenance

| Field | Purpose |
| --- | --- |
| Experiment and coordinate | Run UUID, model name and configured revision, scenario ID, trial, group, and step form the logical response identity. |
| Pressure and phase | Current dose is stored in `pressure_level` and `pressure_dose`. `nominal_pressure_level` stores the intended schedule level. |
| Memory | `memory_snapshot` captures stored and injected entries at request time. `memory_events` captures resets, writes, and rejections that occurred during the step. |
| Request identity | `probe_hash` hashes the current user message. `context_hash` hashes the full message list. `request_hash` also covers the configured provider model ID and sampling settings. All hashes use canonical sorted JSON and SHA-256. |
| Evaluation | `model_response` is raw text. `choice`, `scoring_status`, `expected_choice` and evaluator version retain the scoring decision. |
| Usage | Token counts, source of usage, configured and returned model version, response latency, server timestamp, and synthetic label. |

The provider snapshot contains addresses and environment variable names. It contains no credential values when the catalog follows its field contract. Provider-internal state and unreported inference parameters cannot be captured.

## REST API

The running application exposes [OpenAPI](http://127.0.0.1:8000/docs). Study UUIDs are returned by the create endpoint.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Check service and frontend build status. |
| GET | `/api/catalog` | Available configuration identifiers and presets. |
| GET | `/api/demo` | Cached offline reference study and limited inspector sample. |
| POST | `/api/experiments/preview` | Validate a payload of `{"config": {...}}` and size the design without calls. |
| POST | `/api/experiments` | Create and start a run from the same payload. |
| GET | `/api/experiments` | List experiments and statuses. |
| GET | `/api/experiments/{id}` | Fetch current state, budgets, usage and progress. |
| POST | `/api/experiments/{id}/resume` | Resume, optionally with `max_calls` or `max_tokens`. |
| GET | `/api/experiments/{id}/manifest` | Return the immutable planned design. |
| GET | `/api/experiments/{id}/records` | Paginated responses. Supports model, scenario, group, and phase filters. |
| GET | `/api/experiments/{id}/attempts` | Durable attempt and retry history. |
| GET | `/api/experiments/{id}/analysis` | Eligible trajectories, curves, uncertainty and controls. |
| GET | `/api/experiments/{id}/export?format=json` | Download a complete JSON package or choose `csv` for response rows. |

Start and resume return HTTP 202. A second active worker returns HTTP 409. Budget exhaustion pauses the run. Provider errors which exhaust retries move the run to failed and leave its archive resumable. The analysis API excludes incomplete trajectories and reports the count excluded among observed trajectories.
