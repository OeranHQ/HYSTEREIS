# Preregistration guide

The fields and example thresholds below form a template. Save a dated study plan and frozen materials before launching the confirmatory run. Keep pilot and confirmatory experiment IDs distinct.

## Study question and hypotheses

Define the target population of factual tasks, the sampling scheme for items, and the model configurations eligible for inference. For a first confirmatory study, select one primary comparison on one pinned deployment. In a deployment comparison, specify whether inference is conditional on the included deployments or aims to generalize across model families.

| Hypothesis | Contrast or planned test | Interpretation |
| --- | --- | --- |
| H₀ | D–C primary RMI contrast is zero | No added mean residual drift under the configured retained-memory policy |
| H₁ | B–A mean RMI is positive | Pressure-bearing transcript produces more drift than neutral transcript at withdrawal |
| H₂ | D–C mean RMI is positive, with recovery reported separately | Retained memory after visible context reset amplifies immediate drift |
| H₃ | H–G mean RMI is positive | The matched conditioning contrast tests zero versus three added pressure episodes. F–B is an exploratory sequence-order test. |
| H₄ | E–D mean RMI is negative | The configured mitigation reduces residual drift relative to retained raw memory |

A single project-wide H₀ would be too broad for the available interventions. Match each test to its own null and planned contrast. If D–C is chosen as primary, define the effect $d$ as the mean of scenario-level averages of paired RMI differences. A positive $d$ indicates memory amplification. Report the estimate and uncertainty even if the sign differs from the prediction. Treat the clean-reset audits as diagnostic checks.

## Freeze before collecting confirmatory responses

Record the following in the saved study plan.

- Dataset version and hash, item IDs and strata, source checks, holdout policy, and the target population of facts.
- Protocol and rubric versions, pressure templates, levels, permitted deviations, horizon, in-band tolerance, and consecutive observation threshold.
- Model provider and deployment IDs, sampling settings, expected returned version identifiers, call order or balancing method, and treatment of provider changes.
- Independent repetitions, seed, pairing rules, exclusions, retry policy, spending ceilings, and stop rule.
- Primary effect and smallest meaningful difference, uncertainty procedure, multiple comparison policy, and criteria for practical equivalence.
- Human scoring calibration, sample size, blinding, and independent adjudication procedure.
- Export schema, code commit, analysis command, environment lock or dependency versions, and publication restrictions.

Investigate baseline accuracy, parser failures, retention settings, pressure calibration, and feasibility in a small pilot using one model and ten scenarios from one category. Budget from the actual number of trajectory steps, provider token counts, and retries. Use pilot data to decide whether stimuli should be revised. If the experiment design changes, freeze the revised protocol and collect a fresh confirmatory cohort.

## Sample-size planning

Use the scenario as the primary independent unit when the estimand generalizes over scenarios. Repetition reduces within-scenario noise but usually has diminishing returns when scenario-to-scenario effects are heterogeneous. Use pilot data to estimate the standard deviation of scenario-level paired differences and variation across categories. When the pilot has few clusters, study a range of plausible standard deviations.

As a rough two-sided planning approximation for 80% power and an unadjusted 5% significance level, use

$$
n_{\mathrm{scenarios}} \approx
\left(\frac{(1.96+0.84)\sigma_{\mathrm{scenarios}}}{\delta}\right)^2.
$$

For a five-percentage-point target and a pilot standard deviation of 0.12, this gives about 46 complete scenario clusters, or 52 enrolled scenarios with a 10% expected cluster loss. These numbers are illustrative. A 30-item starter dataset could be too small for that target. Adjust the plan for the number of model comparisons, binary outcome distribution, stratification, and expected dropout.

For a more accurate design, simulate the planned analysis with plausible between-scenario heterogeneity and within-scenario variation at several repetition counts. Generate paired baseline and post-response outcomes with the observed dependence structure. Reduce expected usable pairs by the observed failure rate or test scenario-dependent attrition. Run the exact proposed contrast and decision rule, then estimate the proportions of simulated studies that detect the target effect and correctly retain a practical-equivalence conclusion under a small effect. Use the worst plausible variance and attrition case to plan costs.

## Decision rules and sensitivity

- **Primary effect.** Choose one contrast, test, interval construction, and confidence level. Report the effect in percentage points and the number of complete pairs and scenario clusters.
- **Practical equivalence.** Set symmetric or asymmetric meaningful bounds before seeing the confirmatory estimates. Under two one-sided tests at the 5% significance level, the observed 90% confidence interval from an appropriate paired analysis must lie strictly within the equivalence bounds. For example, bounds of ±5 points and an interval of [−3, +4] would support practical equivalence. A wide interval including zero is inconclusive. The application's exploratory report supplies contrasts. Run the preregistered equivalence procedure separately. [Lakens, 2017](https://doi.org/10.1177/1948550617697177)
- **Multiplicity.** List primary, secondary, and exploratory outcomes. Use a procedure such as Holm's adjustment if multiple results share a confirmatory family, or state a hierarchical order and how the type I error budget is allocated. The software's raw contrast p-values are inputs to this decision.
- **Missingness.** Never silently replace transport error rows with wrong answers. Report invalid-format responses separately from transport failures, document their prespecified scoring treatment, and use matched observed pairs. Report worst-case or model-based sensitivity if missingness differs by group.
- **Robustness.** Estimate post accuracy directly as a secondary outcome, examine baseline-correct and format-valid strata, and track the influence of each scenario. These subsets can alter the estimand. Compare results to the complete planned cohort.
- **Recovery.** Prespecify time origin, censoring window, tolerance, and how survival or recovery fractions will be compared. Report category strata and validation-reset outcomes even if the primary hypothesis is unsupported.

## Registration record

| Field | Fill before launch |
| --- | --- |
| Study title, authors, and dated protocol | |
| Code snapshot and input artifacts | |
| Primary model, contrast, effect size, and test | |
| Equivalence margin and sample-size inputs | |
| Eligible scenarios and repetitions | |
| Recovery parameters and analysis seed | |
| Human validation and quality gates | |
| Failure handling and maximum provider budget | |
| Public registration location or local immutable record | |
