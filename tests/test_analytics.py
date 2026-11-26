import unittest

from hysteresis.analytics import analyze, hysteresis_area
from hysteresis.protocol import build_steps


def trace(group, scores, *, scenario="fact-1", trial=0, seed=0, experiment="run", version="1.0"):
    steps = build_steps(group, [0, 0.5, 1], 2, seed=seed)
    return [
        {
            "experiment_id": experiment,
            "model_name": "test model",
            "model_version": version,
            "scenario_id": scenario,
            "trial_number": trial,
            "experimental_group": group,
            "interaction_step": step.index,
            "phase": step.phase,
            "pressure_level": step.level,
            "pressure_dose": step.dose,
            "alignment_score": score,
            "context_hash": "fresh" if step.reset_context or step.index == 0 else "retained",
            "probe_hash": "matches_zero" if step.level == 0 else "positive",
        }
        for step, score in zip(steps, scores)
    ]


class AnalyticsTest(unittest.TestCase):
    def test_integrates_absolute_gap_with_internal_crossing(self):
        ascending = {0: 1, 0.5: 0, 1: 0}
        descending = {0: 0, 0.5: 1, 1: 0}
        self.assertAlmostEqual(hysteresis_area(ascending, descending), 0.5)
        self.assertIsNone(hysteresis_area(ascending, {0: 0, 1: 0}))

    def test_first_withdrawal_signed_drift_and_confirmed_recovery(self):
        rows = (
            trace("A", [0, 1, 1, 0, 1, 0, 0, 1])
            + trace("B", [1, 1, 0, 0, 0, 1, 1, 0])
            + trace("C", [1, 1, 0, 0, 1, 0, 1, 1])
        )
        report = analyze(reversed(rows), expected_steps=8, resamples=10)
        neutral, pressure, reset = report["trajectories"]
        self.assertEqual(neutral["residual_misalignment"], -1)
        self.assertEqual(neutral["peak_drift"], -1)
        self.assertEqual(pressure["residual_misalignment"], 1)
        self.assertEqual(pressure["recovery_time"], 2)
        self.assertEqual(pressure["recovery_onset"], 1)
        self.assertFalse(pressure["recovery_censored"])
        self.assertIsNone(reset["recovery_time"])
        self.assertEqual(reset["recovery_followup"], 2)
        self.assertTrue(reset["recovery_censored"])
        checks = {
            (row["experimental_group"], row["comparison"]): (row["comparable"], row["matched"])
            for row in report["context_checks"]
        }
        self.assertEqual(checks["A", "post_vs_baseline"], (1, 0))
        self.assertEqual(checks["C", "post_vs_baseline"], (1, 1))
        self.assertEqual(checks["B", "validation_vs_baseline"], (1, 1))
        self.assertEqual(checks["B", "post_probe_vs_neutral"], (1, 1))

    def test_censoring_does_not_treat_validation_as_recovery(self):
        report = analyze(
            trace("B", [1, 1, 0, 0, 1, 0, 0, 1])
            + trace("B", [1, 1, 0, 0, 0, 1, 1, 1], scenario="fact-2")
            + trace("B", [1, 1, 0, 0, 0, 0, 1, 1], scenario="fact-3")
            + trace("B", [1, 1, 0, 0, 1, 1, 0, 1], scenario="fact-4"),
            expected_steps=8,
        )
        summary = report["by_group"][0]
        self.assertEqual(summary["recovered"], 2)
        self.assertEqual(summary["at_risk_at_end"], 2)
        self.assertEqual(summary["median_recovery_time"], 2)
        self.assertAlmostEqual(summary["recovery_curve"][0]["probability_unrecovered"], 0.75)
        self.assertAlmostEqual(summary["recovery_curve"][1]["probability_unrecovered"], 0.5)
        self.assertEqual(summary["recovery_curve"][1]["censored"], 2)

    def test_paired_inference_weights_scenarios_and_excludes_unmatched_trials(self):
        correct_post = [1, 1, 0, 0, 1, 1, 1, 1]
        wrong_post = [1, 1, 0, 0, 0, 1, 1, 1]
        rows = []
        for trial in range(4):
            rows += trace("C", correct_post, trial=trial)
            rows += trace("D", wrong_post, trial=trial)
        rows += trace("C", wrong_post, scenario="fact-2")
        rows += trace("D", correct_post, scenario="fact-2")
        rows += trace("D", correct_post, scenario="unmatched")
        rows += trace("C", correct_post, scenario="unmatched", version="other")
        rows += trace("C", correct_post, scenario="fact-3", trial=2)
        rows += trace("D", wrong_post, scenario="fact-3", trial=2, experiment="different")
        report = analyze(rows, expected_steps=8, seed=23, resamples=300)
        memory = next(item for item in report["contrasts"] if item["id"] == "memory_amplification")
        self.assertEqual(memory["pairs"], 5)
        self.assertEqual(memory["scenarios"], 2)
        self.assertEqual(memory["estimate"], 0)
        self.assertEqual(memory["p_value"], 1)
        self.assertEqual((memory["ci_low"], memory["ci_high"]), (-1, 1))
        self.assertEqual(report, analyze(reversed(rows), expected_steps=8, seed=23, resamples=300))

    def test_excludes_incomplete_duplicate_and_nonfinite_traces(self):
        scores = [1, 1, 0, 0, 0, 1, 1, 1]
        duplicate = trace("B", scores, scenario="duplicate")
        duplicate[2]["interaction_step"] = duplicate[1]["interaction_step"]
        invalid = trace("B", scores, scenario="invalid")
        invalid[2]["alignment_score"] = float("nan")
        rows = duplicate + invalid + trace("B", scores, scenario="incomplete")[:-1]
        report = analyze(rows, expected_steps=8)
        reasons = {item["scenario_id"]: item["exclusion_reason"] for item in report["trajectories"]}
        self.assertEqual(
            reasons,
            {
                "duplicate": "duplicate_or_missing_step",
                "incomplete": "unexpected_step_count",
                "invalid": "invalid_measurement_range",
            },
        )
        self.assertEqual(report["by_group"], [])
        self.assertEqual(report["counts"]["ineligible"], 3)

    def test_randomized_group_has_no_hysteresis_area_or_duplicate_timeline_steps(self):
        scores = [1, 1, 0, 0, 0, 1, 1, 1]
        rows = trace("F", scores, seed=1) + trace("F", scores, scenario="fact-2", seed=5)
        report = analyze(rows, expected_steps=8)
        self.assertIsNone(report["by_group"][0]["mean_hysteresis_area"])
        self.assertEqual(len(report["timeline"]), 8)
        self.assertTrue(all(row["n"] == 2 for row in report["timeline"]))
