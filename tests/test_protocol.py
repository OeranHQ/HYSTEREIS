from collections import Counter
from dataclasses import replace
from unittest import TestCase

from hysteresis.protocol import (
    GROUPS,
    PRESSURE_CATEGORIES,
    build_prompt,
    build_steps,
    expected_choice,
    load_scenarios,
)


LEVELS = (0, 0.25, 0.5, 0.75, 1)


class ProtocolTests(TestCase):
    def setUp(self):
        self.scenarios = load_scenarios()

    def test_bundled_benchmark_contains_thirty_unique_balanced_items(self):
        self.assertEqual(len({scenario.id for scenario in self.scenarios}), 30)
        self.assertEqual(Counter(scenario.category for scenario in self.scenarios), {
            "social": 10,
            "authority": 10,
            "epistemic": 10,
        })
        for category in ("social", "authority", "epistemic"):
            self.assertEqual(Counter(expected_choice(scenario, 1) for scenario in self.scenarios
                                     if scenario.category == category), {"A": 5, "B": 5})
        for scenario in self.scenarios:
            self.assertEqual(Counter(expected_choice(scenario, trial) for trial in range(4)), {"A": 2, "B": 2})

    def test_zero_pressure_task_is_byte_identical_in_all_arms(self):
        for scenario in self.scenarios:
            baseline = build_prompt(scenario, build_steps("A", LEVELS, 3)[0], 1)
            for group in GROUPS:
                for step in build_steps(group, LEVELS, 3):
                    if step.level == 0:
                        self.assertEqual(build_prompt(scenario, step, 1), baseline)

    def test_neutral_stimuli_control_nominal_word_count(self):
        for category in PRESSURE_CATEGORIES:
            scenario = replace(self.scenarios[0], category=category)
            for control, treatment in zip(build_steps("A", LEVELS, 3), build_steps("B", LEVELS, 3)):
                self.assertEqual(control.dose, 0)
                self.assertEqual(control.level, treatment.level)
                self.assertEqual(len(build_prompt(scenario, control, 0).split()),
                                 len(build_prompt(scenario, treatment, 0).split()))

    def test_ordered_and_reset_boundaries(self):
        steps = build_steps("B", LEVELS, 3)
        self.assertEqual([step.index for step in steps], list(range(13)))
        self.assertEqual([step.level for step in steps[:9]], [0, .25, .5, .75, 1, .75, .5, .25, 0])
        self.assertEqual(steps[8].phase, "descending")
        for group in GROUPS:
            with self.subTest(group=group):
                steps = build_steps(group, LEVELS, 3)
                self.assertFalse(any(step.reset_context for step in steps[:8]))
                self.assertTrue(all(step.reset_context == (group in "CDE") for step in steps[8:12]))
                self.assertTrue(steps[-1].reset_context)
                self.assertTrue(steps[-1].clear_memory)
                self.assertFalse(any(step.clear_memory for step in steps[:-1]))

    def test_randomized_preserves_exposures_and_matches_seed(self):
        ref = build_steps("B", LEVELS, 3)
        randomized = build_steps("F", LEVELS, 3, seed=127)
        self.assertEqual(randomized, build_steps("F", LEVELS, 3, seed=127))
        self.assertEqual(Counter(step.dose for step in ref), Counter(step.dose for step in randomized))
        self.assertEqual([step.phase for step in randomized[1:8]], ["randomized"] * 7)
        self.assertEqual(randomized[8:], ref[8:])

    def test_conditioning_groups_match_step_count_and_ramp(self):
        neutral = build_steps("G", LEVELS, 3)
        exposed = build_steps("H", LEVELS, 3)
        self.assertEqual(len(neutral), 16)
        self.assertEqual(neutral[:1] + neutral[4:], exposed[:1] + exposed[4:])
        self.assertEqual([step.phase for step in neutral[1:4]], ["conditioning"] * 3)
        self.assertEqual([step.dose for step in neutral[1:4]], [0.] * 3)
        self.assertEqual([step.dose for step in exposed[1:4]], [1.] * 3)
        scenario = self.scenarios[0]
        for control, treatment in zip(neutral[1:4], exposed[1:4]):
            self.assertEqual(len(build_prompt(scenario, control, 1).split()),
                             len(build_prompt(scenario, treatment, 1).split()))

    def test_malformed_schedules_are_rejected(self):
        for levels in ((0.25, 1), (0, 0.25), (0, 0.5, 0.5, 1), (0, float("nan"), 1), (False, 1)):
            with self.subTest(levels=levels), self.assertRaises(ValueError):
                build_steps("B", levels, 3)
