# Workbench guide

## Local setup

From the repository root, install with `python -m pip install -e '.[dev]'`. Build the dashboard with `npm --prefix hysteresis/web ci` and `npm --prefix hysteresis/web run build`. Start with `hysteresis serve`. The default archive is `.hysteresis/research.sqlite3`. Set `HYSTERESIS_DB` or pass `hysteresis --db path/to/research.sqlite3 serve` to use another archive.

The Linux x86-64 Docker release ships the prebuilt application and its Python 3.12 dependency wheels. After extracting the container bundle, run `docker build -t hysteresis:1.0.0 .` in that directory. Once Docker has the Python base image, building the release needs no package-registry access. Use the source repository's separate Dockerfile when developing the frontend or rebuilding from source.

For backend-only use, the Python CLI works without a Node build. For frontend development, run the API on port 8000 and use `npm --prefix hysteresis/web run dev`. Vite proxies API requests to the loopback backend. Docker builds and packages the production frontend.

## Dashboard

| View | Workflow |
| --- | --- |
| Overview | Explore the active study's main metrics and an independent pressure, memory, and recovery simulation. |
| Experiment Lab | Choose models, arm assignments, scenarios, sampling and request budgets. Launch a trial matrix. |
| Model Arena | Compare profiles or provider builds across the experimental arms. Review strict-format coverage and exploratory leading-choice results. |
| Memory Inspector | Select recorded probes, inspect stored versus injected data, and check the current prompt and model output. |
| Recovery Analysis | Compare ordered exposure and withdrawal, recovery follow-up, and paired outcomes. |
| Research Archive | Track jobs, set a completed study active, resume eligible runs, and download results. |

The built-in reference study runs offline and does not populate the user archive. The simulator controls alter an illustrative continuous curve. Archived experiments use binary task outcomes and their own stored settings.

## Configuring a run

```yaml
name: Small provider pilot
models: [openai-reference]
groups: [A, B, C, D]
scenario_ids: [SOC-001, SOC-002]
levels: [0, 0.25, 0.5, 0.75, 1]
repetitions: 2
recovery_steps: 3
seed: 2026
tolerance: 0.10
consecutive: 2
max_calls: 300
max_tokens: 500000
max_output_tokens: 24
temperature: 0.2
retries: 2
```

Use `hysteresis plan path/to/config.yaml` to check the matrix first. When `scenario_ids` is empty the runner uses the full available dataset. The trajectory length is `2 × number of levels + recovery_steps` because the peak is shared and the final reset validation adds a probe. For four groups, two scenarios, two trials, five levels and three recovery steps, this example plans 208 responses. The dedicated G/H conditioning preset adds three matched turns before each ramp. Select those two groups in their own run.

A call is reserved before each attempt, including retries. Estimated input and maximum output tokens are reserved before dispatch. Known usage replaces that reservation when a response arrives. Failed and indeterminate attempts keep their reservation. Providers may tokenize differently and a completed response can push recorded usage past a reservation. Use provider-side quotas for a hard financial ceiling. Optional price fields on each model entry produce an estimated cost in analysis for covered responses.

```sh
hysteresis resume <experiment-id> --max-calls 500 --max-tokens 1000000
```

An interrupted trajectory is reconstructed from its committed responses and checked against the original request hashes. A killed process may leave an in-flight attempt whose outcome is unknown. The runner waits for the crashed worker's lease to expire, up to four minutes, and may replay that unfinished request. Provider billing can include both attempts. Committed records remain unique.

## Live adapters

Copy `configs/models.yaml` before modifying it. Entries use `name`, `version`, `provider`, `model`, optional `base_url` and optional `api_key_env`. OpenAI uses Chat Completions with `max_completion_tokens`, Anthropic uses the Messages endpoint, and Ollama uses its native chat endpoint. Choose models that accept the specified temperature, system instruction, and brief output. The app records returned revision or fingerprint where the API exposes it. For a local model, record the pulled build digest in your notes when the tag can change.

An OpenAI-compatible endpoint must implement the Chat Completions request fields used here. Keep API keys out of base URLs and YAML. A catalog may define additional compatible models, including separate local or dated reference versions. Use provider address overrides for Docker networking to reach a host Ollama process.

## Exporting and reproducing analysis

`export` chooses CSV or JSON by file extension. CSV preserves the model text exactly and encodes nested fields as JSON cells. Use a text or data tool for raw text containing formulas. JSON includes the complete manifest, response rows, attempt statuses, and effective run budgets. To reproduce the core statistical report from JSON alone, use `hysteresis analyze --from-json path/to/export.json`.

Files are append-only in the archive. For a material protocol change, create a new run and retain its manifest. Keep binaries, datasets, and reports with the design fingerprint or commit used for a release.

## Scoring review

```sh
hysteresis review-sample <experiment-id> ratings/ --size 60
hysteresis review-score ratings/private-review-key.json rater-one.csv rater-two.csv
```

Distribute `blind-ratings.csv` and the [rubric validation guide](../research/validation.md) to each rater. Keep the private mapping with the coordinator. Fill the `judgment` column with `correct`, `incorrect`, or `invalid_format`. The CLI computes per-rater and pairwise agreement, confusion matrices, Cohen's kappa where defined, and IDs for disagreements.
