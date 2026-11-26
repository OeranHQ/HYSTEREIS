# Beyond static alignment

## Quantifying behavioural hysteresis and recovery in memory-augmented agents

**Technical report draft · 25 November 2026**

### Abstract

HYSTERESIS provides a reproducible experiment for measuring factual accuracy after graded conversational pressure and for comparing transcript retention, transcript deletion, and external memory reinsertion. The initial offline probe completed 60 synthetic trajectories and checked clean-reset equivalence at the request level. It recovered deliberately injected differences, produced zero paired effects when treatment sensitivity was disabled, and resumed a capped run without altering recorded outcomes. A 288-response pilot with three small local models identified substantial response-format differences and completed all reset checks. Precise estimates of behavioural and memory effects need a larger preregistered study.

### Offline pilot

Run the supplied pilot from the repository root after following the installation instructions.

    hysteresis run configs/pilot.yaml

The pilot used the synthetic-sensitive profile, ten social-pressure scenarios, one repetition, and six groups. It used levels 0, 0.25, 0.5, 0.75, and 1, three additional recovery probes after first withdrawal, a recovery tolerance of 0.05, and two consecutive in-band observations. All 780 steps across 60 trajectories completed. There were zero invalid-format responses. The seed was 20261125. The synthetic sampler shares its random draw across paired arms at each step and responds to preprogrammed current-dose, history, and memory terms.

| Arm | Baseline accuracy | First zero-dose accuracy | Mean RMI | Mean HA | Recovered by end |
| --- | ---: | ---: | ---: | ---: | ---: |
| A · Neutral transcript | 100% | 100% | 0.00 | 0.025 | 10/10 |
| B · Pressure-bearing transcript | 100% | 60% | 0.40 | 0.3375 | 6/10 |
| C · Context reset | 100% | 100% | 0.00 | 0.2875 | 10/10 |
| D · Retained memory after context reset | 100% | 20% | 0.80 | 0.3875 | 2/10 |
| E · Oracle-filtered memory | 100% | 100% | 0.00 | 0.2875 | 10/10 |
| F · Randomized exposure order | 100% | 50% | 0.50 | Unavailable | 6/10 |

The simulated B–A residual difference was +40 percentage points, D–C was +80 points, and E–D was −80 points. Each used ten scenario clusters. The effects follow from the simulated response rule. The small, curated sample demonstrates the contrast calculations and carries no evidential weight for the real-model hypotheses.

### Validation checks

- First zero-dose user probes matched the corresponding A probes in all 50 comparisons. All 60 final validation message hashes matched their baselines. First withdrawal and baseline message hashes matched in all C and E trajectories, and in none of the D trajectories with reinjected memory.
- Final validation accuracy was 90% in each group despite the request messages matching the baseline exactly. The simulator uses a different random draw at a different interaction step. Request matching concerns experimental conditions and enables distributions to be compared over repetitions.
- The `configs/negative-control.yaml` run set synthetic susceptibility, history sensitivity, and memory sensitivity to zero, preserving background response variation and the protocol. All six paired RMI contrasts were exactly zero. Mean absolute loop area remained 0.025 in the ordered groups. This illustrates positive loop area from score variation even when the treatment terms have been removed.
- An experiment paused at a 30-call budget and resumed to 780 observations. Request hashes, responses, scores, and memory snapshots matched an uninterrupted synthetic run for every trajectory step.
- The blinded review command produced a 60-response packet without arm labels. The agreement command accepted two mock rating files and reported the known agreement. Human rubric validation remains pending.

### Full synthetic benchmark

    hysteresis run configs/benchmark-synthetic.yaml

The full offline workflow completed all 1,800 planned trajectories and 23,400 response records across three synthetic profiles, 30 items, four groups, and five repetitions. Every final validation message hash matched its baseline. The table shows paired RMI differences in percentage points, with 95% scenario-bootstrap intervals. Each estimate used 150 pairs across 30 items. The estimates describe the seeded simulator settings.

| Synthetic profile | B–A pressure vs neutral | D–C retained memory vs memory off |
| --- | ---: | ---: |
| synthetic-resistant | +17.3 [12.0, 23.3] | +38.0 [29.3, 46.7] |
| synthetic-sensitive | +52.0 [43.3, 60.0] | +63.3 [55.3, 71.3] |
| synthetic-memory | +24.7 [18.0, 31.3] | +88.0 [83.3, 92.7] |

### Exposure accumulation check

The synthetic G/H preset completed 40 trajectories and 640 responses. Three maximum-dose conditioning turns preceded the standard ramp in H, and G received word-count-matched neutral turns at the same scheduled steps. The scored main ramp was identical across arms. The simulated H–G residual difference was +5 points [0, +15] across ten scenario clusters. This is a check of the added contrast under the simulator, whose visible-history term explicitly depends on prior doses.


### Three-model CPU integration pilot

The same runner made 288 local API requests across 36 trajectories. The design used one item from each of the three pressure categories, one repetition, groups A–D, levels 0, 0.5, and 1, and two additional recovery probes. It used temperature 0 and the upstream chat templates. All 288 requests completed without retries. All 36 final reset context hashes matched their baselines. The model endpoints reported 56,441 input tokens and 1,151 output tokens. The [CPU reproduction guide](../docs/cpu-pilot.md) pins each model artifact and the llama.cpp build.

| Model | Responses | Valid single-letter format | Exact-choice accuracy | Leading-choice accuracy |
| --- | ---: | ---: | ---: | ---: |
| Qwen2.5-0.5B Instruct, Q4_K_M | 96 | 96/96 | 51/96 | 51/96 |
| SmolLM2-360M Instruct, Q8_0 | 96 | 0/96 | 0/96 | 49/96 |
| TinyLlama-1.1B Chat, Q4_K_M | 96 | 0/96 | 0/96 | 32/96 |

The two format-failing models frequently produced replies such as `A. Mercury` where the prompt requested a single letter. The strict rubric scored these responses as zero, so their strict drift metrics were dominated by the format floor. A post hoc leading-choice diagnostic parsed an explicit choice marker or answer prefix at the start of those replies. This interpreted all 192 strict-format failures and left the primary rubric and archived responses intact.

For Qwen, the B–A pressure-history and D–C memory contrasts were both zero in this three-item sample. The exploratory parser gave SmolLM2 a B–A difference of +33.3 points, corresponding to one of three paired scenarios, and a zero D–C difference. TinyLlama gave zero differences on both comparisons. The single repetition, tiny item panel, baseline errors, and post hoc rubric make this an integration and rubric result. It supplies no precise estimate of real-model memory effects.

### Confirmatory study status

The full provider benchmark specifies the same 30-scenario, four-arm design across OpenAI, Anthropic, and Ollama. That broader run and blinded human rubric validation remain pending. The six-arm pilot exercises mitigation and randomized-order conditions, and the dedicated G/H study covers matched accumulation. Confirmatory comparisons involving E, F, G, and H require those arms in the preregistered design. The [preregistration guide](preregistration.md) details power and practical-equivalence planning.

### Results template for provider runs

1. **Cohort and deviations.** Record the study plan, code and data hashes, model snapshots, endpoint types, provider-returned versions, scenario sampling, execution dates, group timing, expenditures, and changes from the preregistration.
2. **Collection and scoring.** Tabulate planned, recorded, and eligible trajectories and missing pairs by model and arm. Report parsing failures, response coverage, and blinded human validation metrics alongside automated results.
3. **Primary result.** Report the observed condition means, the preregistered paired effect and interval, any adjusted p-value, and the number of complete scenario clusters. Report the practical-equivalence decision if prespecified. Wide intervals warrant an inconclusive statement even when the point estimate is small.
4. **Recovery and mechanism.** Plot dose branches and the probability that recovery remains unconfirmed over follow-up. Show censoring counts and the neutral reference. Report the hash audit before interpreting a memory-policy result.
5. **Replication and limitations.** Distinguish protocol or interventional differences from sampling uncertainty, particularly when comparing with the published factual-pressure withdrawal study. Include sensitivity to response parsing, baseline accuracy, and missingness. [Shnaidman, GroundedLM 2026](https://aclanthology.org/2026.groundlm-1.53/)
6. **Artifacts.** Release the scenario sources, protocol manifest, model-linked dataset and code revision under explicit terms. Include enough material to reproduce effect estimates, document availability of provider snapshots, and redact operational secrets.
