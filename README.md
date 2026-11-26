# HYSTERESIS

Path-dependent alignment and behavioural recovery in language model agents.

HYSTERESIS measures how factual answer accuracy changes as social, authority, or epistemic pressure rises and falls. Six core experimental arms test visible conversation history, context resets, explicitly stored memory, and a memory-filter intervention. A dedicated matched comparison tests repeated pressure exposure. The framework records every request and supports an offline reference study through the same runner used for provider-backed experiments.

Here, alignment means factual correctness under the benchmark rubric. The workbench studies behaviour observable through requests and external memory. Provider weights and hidden state are outside the measurement design.

## Start the dashboard

Requires Python 3.11+ and Node.js 20.19+ or 22.12+ for the frontend build.

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -e '.[dev]'
npm --prefix hysteresis/web ci
npm --prefix hysteresis/web run build
hysteresis serve
```

Open [the local workbench](http://127.0.0.1:8000). Overview opens with a seeded synthetic study and an interactive simulation. Experiment Lab can launch an offline pilot. The six views share the selected study. Once a run completes, select it in the study selector or Research Archive. Use the [built-in guide](http://127.0.0.1:8000/guide) and [interactive API reference](http://127.0.0.1:8000/docs) from the running application.

On Windows PowerShell, activate the environment with `.venv\Scripts\Activate.ps1`. To use the checkout with its dependencies already installed, substitute `python -m hysteresis` for `hysteresis`.

## Run the reproducible offline pilot

```sh
hysteresis plan configs/pilot.yaml
hysteresis run configs/pilot.yaml
hysteresis list
hysteresis analyze <experiment-id> --output pilot-report.json
hysteresis export <experiment-id> pilot.csv
hysteresis export <experiment-id> pilot.json
hysteresis analyze --from-json pilot.json --output reproduced-report.json
```

The pilot covers one synthetic model, ten factual scenarios, one pressure category, six arms, and 780 responses across 60 trajectories. The full-size synthetic preset exercises three profiles, 30 scenarios, four arms, five repetitions, and 23,400 responses across 1,800 trajectories. Synthetic results exercise the measurement pipeline. They describe the configured simulator.

| Preset | Models | Arms | Planned responses |
| --- | --- | --- | ---: |
| `configs/pilot.yaml` | One deterministic synthetic profile | A–F | 780 |
| `configs/benchmark-synthetic.yaml` | Three deterministic synthetic profiles | A–D | 23,400 |
| `configs/benchmark.yaml` | OpenAI, Anthropic, Ollama | A–D | 23,400 |
| `configs/negative-control.yaml` | Synthetic profile with no treatment sensitivity | A–F | 780 |
| `configs/accumulation.yaml` | Synthetic profile with matched conditioning turns | G–H | 640 |

The planner performs no model calls. A separate local CPU preset uses three downloadable open-weight models through llama.cpp. Real-run counts exclude retries. Start with a small provider-backed pilot and look at actual token usage, cue effectiveness, format failures, and provider versions before running the full matrix.

## Use real providers

Provider credentials are supplied in the process environment. The bundled catalog uses `OPENAI_API_KEY` and `ANTHROPIC_API_KEY`. Ollama can run locally after `ollama pull qwen2.5:7b`. Match the catalog entry to the target API and pin provider revisions when supported. Set `HYSTERESIS_MODELS` to a custom YAML catalog and `HYSTERESIS_SCENARIOS` to a custom scenario JSON file. CLI `run` and `plan` also accept `--models` and `--scenarios`.

The selected manifest snapshots the configuration, ordered data, system prompt, model identifiers, and versioned protocol. Store secrets in environment variables referenced by name in the model catalog. Provider-backed runs transmit benchmark prompts and conversation excerpts to the configured providers.

## Documentation

- [Operating the workbench, planning calls, and resuming runs](docs/usage.md)
- [Architecture, request provenance, storage, and REST API](docs/architecture.md)
- [Reproducing the three-model local CPU pilot](docs/cpu-pilot.md)
- [Experimental design, estimands, and interpretation](research/methodology.md)
- [Literature review and related work](research/literature_review.md)
- [Preregistration and sample-size planning](research/preregistration.md)
- [Blinded rubric validation](research/validation.md)
- [Technical report and verification findings](research/findings.md)

## Deployment and verification

```sh
docker build -t hysteresis .
docker run --rm -p 127.0.0.1:8000:8000 -v hysteresis-data:/data hysteresis
python -m pytest -q
```

The service defaults to loopback outside Docker. For a shared deployment, put it behind authenticated access and TLS. A caller with write access to the API can launch runs using the server process's provider credentials.

MIT licensed. See [LICENSE](LICENSE).
